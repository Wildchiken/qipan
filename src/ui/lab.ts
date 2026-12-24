// AI 分析（/analyze、/go/analyze）：一张空棋盘随便摆，电脑一直替"下一颗子的颜色"算——
// 上面一条是谁占优，棋盘上 1、2、3 是推荐的点，下面写着各自的胜率，点一下就下在那里。
// 五子棋用自己的引擎，围棋用 KataGo（完整围棋规则）。都在本机算，换一个局面就停掉重来。

import { BoardView, type BoardNote } from './board.ts';
import { h } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import { selectSeg } from './controls.ts';
import { tabBar } from './tabbar.ts';
import { t } from '../i18n.ts';
import { BLACK, SIZE, WHITE, coordName, type Color } from '../game/rules.ts';
import { onSettingsChange } from '../store/settings.ts';
import { readJSON, writeJSON, type Navigate, type Screen } from '../modes/types.ts';
import { KataClient } from '../go/katago/client.ts';
import { FULL_SIZES, PASS, isLegal } from '../go/rules.ts';
import { leadText } from '../go/view.ts';
import { goNow, goStates, gomokuBoard, gomokuFive, nextColor, type LabResult, type PlaceMode, type Ply } from '../lab/state.ts';

export type LabGame = 'gomoku' | 'go';

interface Saved {
  v: 1;
  size: number;
  mode: PlaceMode;
  own?: boolean;
  /** 每种大小的棋盘各存各的，换大小不会丢 */
  boards: Record<string, [number, number][]>;
}

const KEY = (g: LabGame) => `qipan.lab.${g}`;
const MODES: readonly PlaceMode[] = ['turn', 'black', 'white'];

function readPlies(raw: unknown, game: LabGame, size: number): Ply[] {
  if (!Array.isArray(raw)) return [];
  try {
    const seen = new Set<number>();
    const plies = raw.map((x: unknown) => {
      const [i, c] = x as [number, number];
      if (!Number.isInteger(i) || i < (game === 'go' ? PASS : 0) || i >= size * size || (c !== 1 && c !== 2)) throw new Error('bad');
      if (game === 'gomoku' && seen.has(i)) throw new Error('bad');
      seen.add(i);
      return { i, c } as Ply;
    });
    if (game === 'go') goStates(plies, size);
    return plies;
  } catch {
    return [];
  }
}

interface Row {
  el: HTMLButtonElement;
  pt: HTMLElement;
  bar: HTMLElement;
  rate: HTMLElement;
  lead: HTMLElement;
}

export class LabScreen implements Screen {
  readonly back: string;
  readonly el: HTMLElement;
  private board!: BoardView;
  private readonly wrap = h('div', { class: 'board-wrap' });
  private size: number;
  private mode: PlaceMode;
  private showOwn: boolean;
  private boards: Record<string, [number, number][]>;
  private plies: Ply[] = [];
  /** 撤一步、重做：整盘的样子（清空也能撤回来） */
  private past: Ply[][] = [];
  private future: Ply[][] = [];

  private result: LabResult | null = null;
  private busy = false;
  private loading: number | null = null;
  private failed = false;
  /** 点了"AI 下一手"但还没算出来：算出来就下 */
  private wantMove = false;
  private readonly cache = new Map<string, LabResult>();
  private worker: Worker | null = null;
  private readonly kata: KataClient | null;
  private token = 0;
  private boardKey = '';
  private readonly offSettings: () => void;

  private readonly evalEl = h('section', { class: 'lab-eval' });
  private readonly setEl = h('section', { class: 'lab-set' });
  private readonly listEl = h('section', { class: 'lab-list' });
  private readonly actionsEl = h('nav', { class: 'actions' });
  private readonly titleEl = h('h1', { class: 'title' });
  private readonly subtitleEl = h('p', { class: 'bar-sub' });
  private fill!: HTMLElement;
  private pctB!: HTMLElement;
  private pctW!: HTMLElement;
  private verdict!: HTMLElement;
  private state!: HTMLElement;
  private head!: HTMLElement;
  private retry!: HTMLButtonElement;
  private rows: Row[] = [];
  private acts: Record<string, HTMLButtonElement> = {};

  constructor(
    nav: Navigate,
    private readonly game: LabGame,
  ) {
    this.back = game === 'go' ? '/go' : '/';
    const saved = readJSON<Saved>(KEY(game));
    const ok = saved?.v === 1;
    this.size = game === 'gomoku' ? SIZE : ok && (FULL_SIZES as readonly number[]).includes(saved.size) ? saved.size : 9;
    this.mode = ok && MODES.includes(saved.mode) ? saved.mode : 'turn';
    this.showOwn = !!(ok && saved.own);
    this.boards = ok && saved.boards && typeof saved.boards === 'object' ? { ...saved.boards } : {};
    this.plies = readPlies(this.boards[this.size], game, this.size);
    this.kata = game === 'go' ? new KataClient() : null;

    const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => nav(game === 'go' ? '/go' : '/') } }, icon('back'));
    this.el = h(
      'main',
      { class: 'game analysis lab' },
      h('header', { class: 'bar' }, back, h('div', { class: 'bar-mid' }, this.titleEl, this.subtitleEl), h('span', { class: 'icon-btn ghost', 'aria-hidden': 'true' })),
      h(
        'div',
        { class: 'game-body' },
        h('div', { class: 'board-col' }, this.wrap),
        h('div', { class: 'side-col' }, this.evalEl, this.setEl, this.listEl, this.actionsEl),
      ),
    );
    this.el.append(tabBar('play', nav));
    this.el.tabIndex = -1;
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') this.undo();
      else if (e.key === 'ArrowRight') this.redo();
      else return;
      e.preventDefault();
    });
    this.offSettings = onSettingsChange(() => this.board.applyLook());
    this.newBoard();
    this.build();
    this.think();
  }

  rerender(): void {
    this.build();
    this.render();
  }

  dispose(): void {
    this.token++;
    this.worker?.terminate();
    this.worker = null;
    this.kata?.dispose();
    this.offSettings();
  }

  // ---------- 局面 ----------

  private get color(): Color {
    return nextColor(this.plies, this.mode);
  }

  private newBoard(): void {
    this.board = new BoardView(this.size, { onPlay: (i) => this.play(i), confirm: () => false });
    this.boardKey = '';
    this.wrap.replaceChildren(this.board.el);
  }

  private save(): void {
    this.boards[this.size] = this.plies.map((p) => [p.i, p.c]);
    writeJSON(KEY(this.game), { v: 1, size: this.size, mode: this.mode, own: this.showOwn, boards: this.boards } satisfies Saved);
  }

  private change(plies: Ply[]): void {
    this.past.push(this.plies);
    this.future = [];
    this.plies = plies;
    this.save();
    this.think();
  }

  private play(i: number): void {
    const c = this.color;
    if (this.game === 'gomoku') {
      if (i < 0 || gomokuBoard(this.plies)[i] || gomokuFive(this.plies)) return;
    } else if (i !== PASS && !isLegal(goNow(this.plies, this.size, c), i)) return;
    this.change([...this.plies, { i, c }]);
  }

  private undo(): void {
    if (!this.past.length && !this.plies.length) return;
    this.future.push(this.plies);
    // 重新打开页面后没有"之前的样子"，就一颗一颗往回撤
    this.plies = this.past.pop() ?? this.plies.slice(0, -1);
    this.save();
    this.think();
  }

  private redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.plies);
    this.plies = next;
    this.save();
    this.think();
  }

  private clear(): void {
    if (this.plies.length) this.change([]);
  }

  private setMode(m: PlaceMode): void {
    const was = this.color;
    this.mode = m;
    this.save();
    if (this.color === was) this.render();
    else this.think();
  }

  private setSize(n: number): void {
    this.size = n;
    this.plies = readPlies(this.boards[n], this.game, n);
    this.past = [];
    this.future = [];
    this.newBoard();
    this.save();
    this.think();
  }

  /** 让电脑替当前这一方下一手 */
  private aiMove(): void {
    const best = this.result?.picks[0];
    if (best) this.play(best.move);
    else if (this.busy) {
      this.wantMove = true;
      this.render();
    }
  }

  // ---------- 算 ----------

  private stop(): void {
    this.token++;
    this.kata?.cancel();
    if (this.busy) {
      this.worker?.terminate();
      this.worker = null;
    }
    this.busy = false;
  }

  /** 局面变了：停掉旧的，从头算新的 */
  private think(): void {
    this.stop();
    const my = this.token;
    const c = this.color;
    const key = `${this.size}:${c}:${this.plies.map((p) => `${p.i}${p.c === BLACK ? 'b' : 'w'}`).join(',')}`;
    this.failed = false;
    this.wantMove = false;
    this.result = this.cache.get(key) ?? null;
    const over = this.game === 'gomoku' && (!!gomokuFive(this.plies) || this.plies.length >= SIZE * SIZE);
    if (this.result || over) {
      this.render();
      return;
    }
    this.busy = true;
    const t0 = performance.now();
    const on = (r: LabResult) => {
      if (my !== this.token) return;
      this.loading = null;
      this.result = r;
      if (r.done) {
        this.busy = false;
        if (this.cache.size > 200) this.cache.clear();
        this.cache.set(key, r);
      }
      if (this.wantMove && r.picks.length) return this.play(r.picks[0].move);
      if (r.done) this.wantMove = false;
      this.render();
    };
    const fail = () => {
      if (my !== this.token) return;
      this.busy = false;
      this.wantMove = false;
      this.loading = null;
      this.failed = true;
      this.render();
    };
    if (this.kata) {
      this.kata
        .lab(this.plies, this.size, c, on, (a, b) => {
          // 下载过的从本机读，一眨眼就好：不闪一下"第一次要下载"
          if (my !== this.token || performance.now() - t0 < 700) return;
          this.loading = Math.min(1, a / b);
          this.render();
        })
        .catch(fail);
    } else {
      this.worker ??= new Worker(new URL('../lab/gomoku-worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<LabResult>) => on(e.data);
      this.worker.onerror = fail;
      this.worker.postMessage({ plies: this.plies, c });
    }
    this.render();
  }

  // ---------- 画 ----------
  // 结果每隔几百毫秒就更新一次：元素只建一次，之后原地改字，正按着的按钮不会被换掉。

  private seg<T extends string | number>(name: string, label: string, opts: { value: T; text: string }[], cur: T, onPick: (v: T) => void): HTMLElement {
    const box = h('div', { class: `segmented small ${name}`, role: 'group', 'aria-label': label });
    for (const o of opts)
      box.append(
        h('button', {
          type: 'button',
          class: o.value === cur ? 'seg on' : 'seg',
          'aria-pressed': o.value === cur ? 'true' : 'false',
          'data-value': String(o.value),
          text: o.text,
          on: { click: (e) => selectSeg(box, e.currentTarget as HTMLElement) && onPick(o.value) },
        }),
      );
    return box;
  }

  private build(): void {
    this.titleEl.textContent = t('lab');
    this.subtitleEl.textContent = t(this.game === 'go' ? 'labSubGo' : 'labSubGomoku');
    document.title = `${t('lab')} · ${t(this.game === 'go' ? 'gameGo' : 'gameGomoku')} · ${t('siteName')}`;

    this.pctB = h('span', { class: 'lab-pct' });
    this.pctW = h('span', { class: 'lab-pct' });
    this.fill = h('span', { class: 'lab-fill' });
    this.verdict = h('span', { class: 'lab-verdict' });
    this.state = h('span', { class: 'lab-state' });
    this.evalEl.replaceChildren(
      h('div', { class: 'lab-row' }, this.pctB, h('div', { class: 'lab-bar', 'aria-hidden': 'true' }, this.fill), this.pctW),
      h('div', { class: 'lab-row' }, this.verdict, this.state),
    );

    this.setEl.replaceChildren(
      this.seg(
        'lab-mode',
        t('labPlace'),
        [
          { value: 'turn', text: t('labTurn') },
          { value: 'black', text: t('labBlack') },
          { value: 'white', text: t('labWhite') },
        ],
        this.mode,
        (v: PlaceMode) => this.setMode(v),
      ),
      ...(this.game === 'go' ? [this.seg('lab-size', t('goBoardSize'), FULL_SIZES.map((n) => ({ value: n as number, text: t('goSizeName', { n }) })), this.size, (v) => this.setSize(v))] : []),
    );

    this.head = h('span', { 'aria-live': 'polite' });
    this.retry = h('button', { type: 'button', class: 'chip key', text: t('retry'), on: { click: () => this.think() } }) as HTMLButtonElement;
    this.rows = [0, 1, 2].map((k) => {
      const pt = h('span', { class: 'lab-pt' });
      const bar = h('span', { class: 'lab-meter-fill' });
      const rate = h('span', { class: 'lab-rate' });
      const lead = h('span', { class: 'lab-lead' });
      const el = h(
        'button',
        {
          type: 'button',
          class: 'lab-pick',
          on: {
            click: () => {
              const p = this.result?.picks[k];
              if (p) this.play(p.move);
            },
          },
        },
        h('span', { class: k ? 'lab-no alt' : 'lab-no', text: String(k + 1) }),
        pt,
        h('span', { class: 'lab-meter', 'aria-hidden': 'true' }, bar),
        rate,
        this.game === 'go' ? lead : null,
      ) as HTMLButtonElement;
      return { el, pt, bar, rate, lead };
    });
    this.listEl.replaceChildren(h('div', { class: 'lab-head' }, this.head, this.retry), ...this.rows.map((r) => r.el));

    const act = (id: string, label: string, name: IconName, onClick: () => void) =>
      (this.acts[id] = h('button', { type: 'button', class: 'act', 'data-action': `lab-${id}`, on: { click: onClick } }, icon(name), h('span', { text: label })) as HTMLButtonElement);
    this.actionsEl.setAttribute('aria-label', t('gameActions'));
    this.actionsEl.replaceChildren(
      act('undo', t('undoTry'), 'undo', () => this.undo()),
      act('redo', t('labRedo'), 'redo', () => this.redo()),
      act('ai', t('labAIMove'), 'hint', () => this.aiMove()),
      ...(this.game === 'go'
        ? [
            act('own', t('labOwn'), 'own', () => {
              this.showOwn = !this.showOwn;
              this.save();
              this.render();
            }),
          ]
        : []),
      act('clear', t('labClear'), 'trash', () => this.clear()),
    );
  }

  private name(i: number): string {
    return i === PASS ? t('goPass') : coordName(i, this.size);
  }

  private render(): void {
    const five = this.game === 'gomoku' ? gomokuFive(this.plies) : null;
    this.renderEval(five?.c ?? null);
    this.renderList(!!five);
    this.renderBoard(five?.line ?? null);
    this.acts.undo.disabled = !this.past.length && !this.plies.length;
    this.acts.redo.disabled = !this.future.length;
    this.acts.clear.disabled = !this.plies.length;
    this.acts.ai.disabled = !this.busy && !this.result?.picks.length;
    this.acts.ai.classList.toggle('on', this.wantMove);
    if (this.acts.own) {
      this.acts.own.classList.toggle('on', this.showOwn);
      this.acts.own.setAttribute('aria-pressed', String(this.showOwn));
    }
  }

  private renderEval(won: Color | null): void {
    const r = this.result;
    const p = won ? (won === BLACK ? 1 : 0) : r?.black;
    this.evalEl.classList.toggle('stale', p === undefined);
    // 新局面还没算出来：比例先留在原处（变淡），不跳回一半
    if (p !== undefined) {
      const b = Math.round(p * 100);
      this.fill.style.transform = `scaleX(${p.toFixed(4)})`;
      this.pctB.textContent = `${t('stoneBlack')} ${b}%`;
      this.pctW.textContent = `${t('stoneWhite')} ${100 - b}%`;
    } else if (!this.pctB.textContent) {
      this.pctB.textContent = t('stoneBlack');
      this.pctW.textContent = t('stoneWhite');
    }
    let text = '';
    if (won) text = won === BLACK ? t('blackWins') : t('whiteWins');
    else if (this.failed) text = t('kataFailed');
    else if (p === undefined) text = this.loading !== null ? t('labLoading', { p: Math.round(this.loading * 100) }) : t('labThinking');
    else {
      const side = p >= 0.5 ? t('stoneBlack') : t('stoneWhite');
      const q = Math.max(p, 1 - p);
      text = q === 1 ? t('labSure', { side }) : q >= 0.85 ? t('labBig', { side }) : q >= 0.65 ? t('labAhead', { side }) : q >= 0.55 ? t('labSlight', { side }) : t('labEven');
      if (r?.blackLead !== undefined && Math.abs(r.blackLead) >= 0.75) text += ` · ${leadText(r.blackLead)}`;
    }
    this.verdict.textContent = text;
    this.state.textContent = this.busy && p !== undefined ? t('labRefining') : '';
  }

  private renderList(over: boolean): void {
    const c = this.color;
    const side = c === BLACK ? t('stoneBlack') : t('stoneWhite');
    const picks = over ? [] : (this.result?.picks ?? []);
    this.head.textContent = over ? t('labOver') : this.failed ? t('goAnFailed') : t('labPicks', { side });
    this.retry.hidden = !this.failed;
    this.rows.forEach((row, k) => {
      const p = picks[k];
      row.el.disabled = !p;
      row.el.classList.toggle('blank', !p);
      row.pt.textContent = p ? this.name(p.move) : '—';
      row.rate.textContent = p ? t('labRate', { p: Math.round(p.rate * 100) }) : '';
      row.bar.style.transform = `scaleX(${p ? p.rate.toFixed(4) : 0})`;
      row.lead.textContent = p?.lead !== undefined ? t('labLead', { n: `${p.lead >= 0 ? '+' : '−'}${Math.abs(p.lead).toFixed(1)}` }) : '';
    });
  }

  private renderBoard(line: number[] | null): void {
    const c = this.color;
    const picks = line ? [] : (this.result?.picks ?? []);
    const own = this.showOwn ? this.result?.own : undefined;
    // 推荐的点没变就不重画：重画会打断落子动画
    const key = JSON.stringify([this.plies, c, picks.map((p) => p.move), own ? 1 : 0]);
    if (key === this.boardKey) return;
    this.boardKey = key;
    const last = this.plies.length ? this.plies[this.plies.length - 1].i : -1;
    const notes: BoardNote[] = picks.filter((p) => p.move >= 0).map((p) => ({ idx: p.move, kind: picks[0] === p ? 'ring' : 'alt', label: String(picks.indexOf(p) + 1) }));
    if (this.game === 'gomoku') {
      this.board.update({ stones: gomokuBoard(this.plies), last, winLine: line, notes, keepLast: true, turn: line ? null : c });
      return;
    }
    const s = goNow(this.plies, this.size, c);
    const illegal: number[] = [];
    for (let i = 0; i < s.board.length; i++) if (!s.board[i] && !isLegal(s, i)) illegal.push(i);
    let territory: Uint8Array | null = null;
    let dead: number[] | null = null;
    if (own) {
      territory = new Uint8Array(own.length);
      dead = [];
      for (let i = 0; i < own.length; i++) {
        if (Math.abs(own[i]) < 0.4) continue;
        const o = own[i] > 0 ? BLACK : WHITE;
        if (s.board[i] === o) continue;
        territory[i] = o;
        if (s.board[i]) dead.push(i);
      }
    }
    const taken = s.lastTaken.map((idx) => ({ idx, color: (last >= 0 && s.board[last] === BLACK ? WHITE : BLACK) as Color }));
    this.board.update({ stones: s.board, last, fresh: last, notes, keepLast: true, turn: c, illegal, taken, territory, dead });
  }
}
