// AI 分析（/analyze、/go/analyze）：一张空棋盘随便摆，电脑一直替"下一颗子的颜色"算——
// 上面一条是谁占优，棋盘上 1、2、3 是推荐的点，下面写着各自的胜率，点一下就下在那里。
// 五子棋先用自己的引擎马上给结果，Rapfi（src/lab/rapfi/）下载好以后换成它；围棋用 KataGo。都在本机算，换一个局面就停掉重来。

import { BoardView, type BoardNote } from './board.ts';
import { h } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import { selectSeg } from './controls.ts';
import { boardToast, goWhy, nope } from './nope.ts';
import { tabBar } from './tabbar.ts';
import { t } from '../i18n.ts';
import { BLACK, SIZE, WHITE, coordName, forbiddenAt, type Color } from '../game/rules.ts';
import { onSettingsChange } from '../store/settings.ts';
import { readJSON, writeJSON, type Navigate, type Screen } from '../modes/types.ts';
import { KataClient } from '../go/katago/client.ts';
import { DeepClient } from '../lab/rapfi/client.ts';
import { FULL_SIZES, PASS, isLegal } from '../go/rules.ts';
import { leadText } from '../go/view.ts';
import { cachedAnalysis, saveAnalysis } from '../store/analysis-cache.ts';
import { cachedGoAnalysis, noteFor, saveGoAnalysis } from '../go/analysis.ts';
import type { GoStep } from '../go/katago/engine.ts';
import type { AnalysisMessage, AnalysisRequest } from '../ai/analysis-worker.ts';
import type { MoveNote } from '../ai/analysis.ts';
import { Curve, between } from './curve.ts';
import { openImportSheet, readGameFile } from './import-sheet.ts';
import { isPlain, parseGame, type ImportError, type Line } from '../lab/import.ts';
import { goNow, goStates, gomokuBoard, gomokuFive, nextColor, type LabResult, type PlaceMode, type Ply } from '../lab/state.ts';

export type LabGame = 'gomoku' | 'go';

interface Saved {
  v: 1;
  size: number;
  mode: PlaceMode;
  own?: boolean;
  /** 每种大小的棋盘各存各的，换大小不会丢 */
  boards: Record<string, [number, number][]>;
  line?: SavedLine;
}

/** 导入的一盘：原谱、看到第几手、从那里试下的几手 */
interface SavedLine extends Omit<Line, 'plies' | 'game' | 'cut'> {
  plies: [number, number][];
  at: number;
  branch: [number, number][];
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
  private readonly nav: Navigate;
  private board!: BoardView;
  private readonly wrap = h('div', { class: 'board-wrap' });
  size: number;
  private mode: PlaceMode;
  private showOwn: boolean;
  private boards: Record<string, [number, number][]>;
  private plies: Ply[] = [];
  /** 撤一步、重做：整盘的样子（清空也能撤回来） */
  private past: Ply[][] = [];
  private future: Ply[][] = [];

  /** 导入的原谱；没导入就是自由摆棋 */
  private line: Line | null = null;
  /** 看到原谱第几手之后（开局摆的子不算手数） */
  private at = 0;
  private branch: Ply[] = [];
  private branchRedo: Ply[] = [];
  /** 自由摆棋用的棋盘大小：收起棋谱后回到它 */
  private freeSize: number;
  /** 刚往前走了一手：最后一颗才有落子动画 */
  private stepped = true;
  private readonly curve = new Curve((k) => this.goTo(k));
  private rate: (number | undefined)[] = [];
  private bad: number[] = [];
  private curveBusy = false;
  private curveWorker: Worker | null = null;
  private curveKata: KataClient | null = null;
  private timer = 0;

  private result: LabResult | null = null;
  private busy = false;
  private loading: number | null = null;
  private failed = false;
  /** 点了"AI 下一手"但还没算出来：算出来就下 */
  private wantMove = false;
  /** 正拖着曲线走，停下来才算 */
  private pausing = false;
  private readonly cache = new Map<string, LabResult>();
  private worker: Worker | null = null;
  private readonly kata: KataClient | null;
  private readonly deep: DeepClient | null;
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
  private readonly importBtn: HTMLButtonElement;
  private readonly backBtn: HTMLButtonElement;
  private verdict!: HTMLElement;
  private state!: HTMLElement;
  private readonly deepBtn: HTMLButtonElement;
  private head!: HTMLElement;
  private retry!: HTMLButtonElement;
  private rows: Row[] = [];
  private acts: Record<string, HTMLButtonElement> = {};

  constructor(
    nav: Navigate,
    readonly game: LabGame,
  ) {
    this.nav = nav;
    this.back = game === 'go' ? '/go' : '/';
    const saved = readJSON<Saved>(KEY(game));
    const ok = saved?.v === 1;
    this.size = game === 'gomoku' ? SIZE : ok && (FULL_SIZES as readonly number[]).includes(saved.size) ? saved.size : 9;
    this.mode = ok && MODES.includes(saved.mode) ? saved.mode : 'turn';
    this.showOwn = !!(ok && saved.own);
    this.boards = ok && saved.boards && typeof saved.boards === 'object' ? { ...saved.boards } : {};
    this.plies = readPlies(this.boards[this.size], game, this.size);
    this.freeSize = this.size;
    if (ok && saved.line) this.restore(saved.line);
    this.kata = game === 'go' ? new KataClient() : null;
    this.deep = game === 'gomoku' ? new DeepClient(() => this.onDeep()) : null;
    this.deepBtn = h('button', { type: 'button', class: 'lab-deep', hidden: true, on: { click: () => this.deep?.start() } });
    this.importBtn = h('button', { type: 'button', class: 'lab-import', on: { click: () => this.openImport() } });
    this.backBtn = h('button', { type: 'button', class: 'lab-back', on: { click: () => this.goTo(this.at) } });

    const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => nav(game === 'go' ? '/go' : '/') } }, icon('back'));
    this.el = h(
      'main',
      { class: 'game analysis lab' },
      h('header', { class: 'bar' }, back, h('div', { class: 'bar-mid' }, this.titleEl, this.subtitleEl), this.importBtn),
      h(
        'div',
        { class: 'game-body' },
        h('div', { class: 'board-col' }, this.wrap),
        h('div', { class: 'side-col' }, this.evalEl, this.curve.el, this.setEl, this.listEl, this.actionsEl),
      ),
    );
    this.el.append(tabBar('play', nav));
    this.el.tabIndex = -1;
    this.el.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === 'ArrowLeft') this.undo();
      else if (e.key === 'ArrowRight') this.redo();
      else return;
      e.preventDefault();
    });
    this.offSettings = onSettingsChange(() => this.board.applyLook());
    // 电脑上：棋谱文件直接拖进来，或者在这一页按粘贴
    this.el.addEventListener('dragover', (e) => e.preventDefault());
    this.el.addEventListener('drop', (e) => {
      e.preventDefault();
      const f = e.dataTransfer?.files[0];
      const text = e.dataTransfer?.getData('text');
      if (f) void readGameFile(f, this).then((r) => this.take(r));
      else if (text) this.take(parseGame(text, this));
    });
    document.addEventListener('paste', this.onPaste);
    this.curve.el.classList.add('lab-curve');
    this.newBoard();
    this.build();
    this.think();
    this.startCurve();
  }

  private readonly onPaste = (e: ClipboardEvent): void => {
    if (!this.el.isConnected || e.target instanceof HTMLInputElement) return;
    const text = e.clipboardData?.getData('text');
    if (text) this.take(parseGame(text, this));
  };

  rerender(): void {
    this.build();
    this.render();
  }

  dispose(): void {
    this.token++;
    this.worker?.terminate();
    this.worker = null;
    this.kata?.dispose();
    this.deep?.dispose();
    this.stopCurve();
    clearTimeout(this.timer);
    document.removeEventListener('paste', this.onPaste);
    this.offSettings();
  }

  // ---------- 局面 ----------

  private get color(): Color {
    const l = this.line;
    if (!l) return nextColor(this.plies, this.mode);
    return (this.branch.length ? undefined : l.plies[l.base + this.at]?.c) ?? nextColor(this.plies, 'turn');
  }

  private newBoard(): void {
    this.board = new BoardView(this.size, { onPlay: (i) => this.play(i), onReject: (i) => nope(this.wrap, goWhy(goNow(this.plies, this.size, this.color), i)), confirm: () => false });
    this.boardKey = '';
    this.wrap.replaceChildren(this.board.el);
  }

  private save(): void {
    const l = this.line;
    if (!l) this.boards[this.size] = pack(this.plies);
    const line = l ? { size: l.size, plies: pack(l.plies), base: l.base, black: l.black, white: l.white, rule: l.rule, openEnd: l.openEnd, at: this.at, branch: pack(this.branch) } : undefined;
    writeJSON(KEY(this.game), { v: 1, size: this.freeSize, mode: this.mode, own: this.showOwn, boards: this.boards, line } satisfies Saved);
  }

  // ---------- 深度分析 ----------

  /** 职业规则的谱不用它：没装职业规则的棋力数据，它会把禁手当好棋 */
  private get deepOn(): boolean {
    return this.deep?.state === 'ready' && this.line?.rule !== 'renju';
  }

  private onDeep(): void {
    const { state } = this.deep!;
    // 算到一半坏了（比如手机内存不够）：换回自己的引擎接着算
    if (state === 'off' && this.busy && !this.worker && !this.pausing) return this.think();
    if (state !== 'ready') return this.renderDeep();
    // 准备好了：眼前的局面和曲线都重算一遍，旧结果先留在屏幕上
    this.cache.clear();
    if (this.deepOn && !this.pausing) this.think(0, true);
    if (!this.curveBusy) this.deepCurve();
    this.renderDeep();
  }

  /** 曲线先粗后细：粗的画完以后，再一手手换成深的 */
  private deepCurve(): void {
    const l = this.line;
    if (!l || !this.deepOn) return;
    const bad = this.bad;
    this.deep!.curve(l.plies, l.base, (n, black) => {
      if (this.line !== l) return;
      const k = n - l.base;
      this.rate[k] = black;
      if (k === this.total) {
        this.bad = [];
        for (let i = 1; i <= k; i++) this.markBad(i);
      } else this.bad = bad;
      this.renderCurve();
    });
  }

  /** 手机上等人点了才下载；下载中写进度；没下成可以再试。平时这个按钮不在 */
  private renderDeep(): void {
    const d = this.deep;
    this.state.textContent = this.stateText();
    this.deepBtn.hidden = !d || d.state === 'ready' || this.line?.rule === 'renju';
    if (!d || this.deepBtn.hidden) return;
    this.state.textContent = '';
    this.deepBtn.disabled = d.state === 'loading';
    const text = d.state === 'loading' ? t('labDeepLoading', { p: Math.round(d.progress * 100) }) : d.state === 'off' ? t('labDeepRetry') : t('labDeepOpen');
    if (this.deepBtn.lastChild?.textContent !== text) this.deepBtn.replaceChildren(icon(d.state === 'off' ? 'again' : 'import'), h('span', { text }));
  }

  private stateText(): string {
    if (this.busy && this.result) return t('labRefining');
    // 深度分析只会自由规则：这里不出现那个按钮，说一句为什么
    if (this.deep && this.line?.rule === 'renju') return t('labNoDeep');
    return this.deepOn && this.result ? t('labDeep') : '';
  }

  // ---------- 导入的一盘 ----------

  private get total(): number {
    return this.line ? this.line.plies.length - this.line.base : 0;
  }

  /** 上次导入的那盘还在 */
  private restore(raw: SavedLine): void {
    const size = this.game === 'gomoku' ? SIZE : raw.size;
    if (this.game === 'go' && !(FULL_SIZES as readonly number[]).includes(size)) return;
    const plies = readPlies(raw.plies, this.game, size);
    const base = Number.isInteger(raw.base) && raw.base >= 0 && raw.base <= plies.length ? raw.base : 0;
    if (!plies.length) return;
    const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
    this.line = { game: this.game, size, plies, base, black: text(raw.black), white: text(raw.white), rule: raw.rule === 'renju' ? 'renju' : 'free', openEnd: Number(raw.openEnd) || 0 };
    this.at = Math.max(0, Math.min(this.total, Math.floor(Number(raw.at)) || 0));
    const head = plies.slice(0, base + this.at);
    this.plies = readPlies([...pack(head), ...(Array.isArray(raw.branch) ? raw.branch : [])], this.game, size);
    if (this.plies.length < head.length) this.plies = head;
    this.branch = this.plies.slice(head.length);
    this.size = size;
    this.stepped = false;
  }

  private openImport(error?: ImportError): void {
    if (this.el.querySelector('.sheet-scrim')) return;
    openImportSheet(this.el, { game: this.game, size: this.size }, (l) => this.take(l), error);
  }

  private take(r: Line | ImportError): void {
    if (typeof r === 'string') return this.openImport(r);
    this.el.querySelector('.sheet-scrim')?.remove();
    if (r.game !== this.game) {
      // 是另一种棋：存到那一页，直接过去
      const key = KEY(r.game);
      const old = readJSON<Saved>(key);
      const n = r.plies.length - r.base;
      const line: SavedLine = { size: r.size, plies: pack(r.plies), base: r.base, black: r.black, white: r.white, rule: r.rule, openEnd: r.openEnd, at: n, branch: [] };
      writeJSON(key, { ...(old?.v === 1 ? old : { v: 1, size: 9, mode: 'turn', boards: {} }), line });
      this.nav(r.game === 'go' ? '/go/analyze' : '/analyze', true);
      return;
    }
    // 自由摆的局面留着，收起棋谱时还在
    if (!this.line) this.save();
    this.stopCurve();
    this.line = r;
    this.rate = [];
    this.bad = [];
    this.show(this.total, []);
    this.startCurve();
    if (r.cut !== undefined) this.toast(t('labCut', { n: r.cut }));
  }

  private toast(text: string): void {
    boardToast(this.wrap, text);
  }

  /** 收起棋谱：回到导入以前自己摆的局面 */
  private closeLine(): void {
    this.stopCurve();
    this.line = null;
    this.branch = [];
    this.branchRedo = [];
    this.at = 0;
    this.size = this.freeSize;
    this.plies = readPlies(this.boards[this.size], this.game, this.size);
    this.past = [];
    this.future = [];
    this.stepped = false;
    this.newBoard();
    this.save();
    this.build();
    this.think();
  }

  /** 换了一盘：棋盘大小、下面的按钮都要跟着换 */
  private show(at: number, branch: Ply[]): void {
    const l = this.line!;
    this.at = at;
    this.branch = branch;
    this.branchRedo = [];
    this.plies = [...l.plies.slice(0, l.base + at), ...branch];
    this.stepped = false;
    if (this.size !== l.size || this.board.el.parentElement !== this.wrap) {
      this.size = l.size;
      this.newBoard();
    }
    this.save();
    this.build();
    this.think();
  }

  /** 看原谱第 k 手之后。拖着走时先只换棋盘，停下来才算 */
  private goTo(k: number): void {
    const l = this.line;
    if (!l || (k === this.at && !this.branch.length)) return;
    this.stepped = k === this.at + 1 && !this.branch.length;
    this.at = k;
    this.branch = [];
    this.branchRedo = [];
    this.plies = l.plies.slice(0, l.base + k);
    this.think(160);
  }

  private setBranch(branch: Ply[], forward: boolean): void {
    const l = this.line!;
    this.branch = branch;
    this.plies = [...l.plies.slice(0, l.base + this.at), ...branch];
    this.stepped = forward;
    this.save();
    this.think();
  }

  private stopCurve(): void {
    this.deep?.stopCurve();
    this.curveWorker?.terminate();
    this.curveWorker = null;
    this.curveKata?.dispose();
    this.curveKata = null;
    this.curveBusy = false;
  }

  private startCurve(): void {
    this.stopCurve();
    this.rate = [];
    this.bad = [];
    const l = this.line;
    if (!l) return;
    const moves = l.plies.map((p) => p.i);
    const plain = isPlain(l);
    this.curveBusy = true;
    this.render();
    const finish = () => {
      this.stopCurve();
      this.render();
      this.deepCurve();
    };
    if (this.game === 'gomoku') {
      const put = (nt: MoveNote, start: number) => {
        this.rate[0] = start;
        this.rate[nt.n + 1] = nt.black;
        if (nt.tag === 'bad' || nt.tag === 'miss') this.bad.push(nt.n + 1);
      };
      const old = plain ? cachedAnalysis(moves, l.rule) : null;
      if (old) {
        old.notes.forEach((nt) => put(nt, old.start));
        return finish();
      }
      if (plain) {
        const notes: MoveNote[] = [];
        const w = new Worker(new URL('../ai/analysis-worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<AnalysisMessage>) => {
          const m = e.data;
          if (m.type === 'note') {
            notes[m.note.n] = m.note;
            put(m.note, m.start);
            this.render();
          } else {
            saveAnalysis(moves, { v: 1, start: this.rate[0] ?? 0.5, notes }, l.rule);
            finish();
          }
        };
        w.onerror = finish;
        w.postMessage({ moves, rule: l.rule, openEnd: l.openEnd } satisfies AnalysisRequest);
        this.curveWorker = w;
      } else {
        const w = new Worker(new URL('../lab/gomoku-worker.ts', import.meta.url), { type: 'module' });
        w.onmessage = (e: MessageEvent<{ k: number; black: number }>) => {
          const k = e.data.k - l.base;
          this.rate[k] = e.data.black;
          this.markBad(k);
          if (k === this.total) finish();
          else this.render();
        };
        w.onerror = finish;
        w.postMessage({ curve: l.plies, base: l.base, rule: l.rule });
        this.curveWorker = w;
      }
      return;
    }
    const old = plain ? cachedGoAnalysis(moves, l.size) : null;
    if (old) {
      this.rate = [old.start, ...old.notes.map((nt) => nt.black)];
      this.bad = old.notes.filter((nt) => nt.tag === 'bad').map((nt) => nt.n + 1);
      return finish();
    }
    // 先隔得远远地看几眼，曲线的样子马上就有，再一层层补细
    const n = this.total;
    const order: number[] = [];
    const seen = new Set<number>();
    const add = (k: number) => {
      if (!seen.has(k)) order.push(k), seen.add(k);
    };
    add(n);
    for (let step = 2 ** Math.ceil(Math.log2(Math.max(1, n / 8))); step >= 1; step /= 2) for (let k = 0; k <= n; k += step) add(k);
    const steps: GoStep[] = [];
    const kata = (this.curveKata = new KataClient());
    kata
      .curve(l.plies, l.size, order.map((k) => k + l.base), (st) => {
        const k = st.k - l.base;
        steps[k] = st;
        this.rate[k] = st.black;
        this.markBad(k, steps);
        this.markBad(k + 1, steps);
        this.render();
      })
      .then(
        () => {
          if (this.curveKata !== kata) return;
          if (plain) saveGoAnalysis(moves, { v: 1, size: l.size, start: steps[0].black, startLead: steps[0].blackLead, notes: moves.map((_, k) => noteFor(moves, k, steps[k], steps[k + 1], l.size)) });
          finish();
        },
        () => this.curveKata === kata && finish(),
      );
  }

  /** 第 k 手让自己的胜率掉了一截：曲线上点一下 */
  private markBad(k: number, steps?: readonly GoStep[]): void {
    const l = this.line!;
    const a = this.rate[k - 1];
    const b = this.rate[k];
    const p = l.plies[l.base + k - 1];
    if (k < 1 || a === undefined || b === undefined || steps?.[k - 1]?.best === p.i) return;
    const before = p.c === BLACK ? a : 1 - a;
    const after = p.c === BLACK ? b : 1 - b;
    if (before > 0.08 && before - after >= (steps ? 0.2 : 0.3) && !this.bad.includes(k)) this.bad.push(k);
  }

  private change(plies: Ply[]): void {
    this.past.push(this.plies);
    this.future = [];
    this.plies = plies;
    this.stepped = true;
    this.save();
    this.think();
  }

  private play(i: number): void {
    const c = this.color;
    if (this.game === 'gomoku') {
      if (i < 0 || gomokuBoard(this.plies)[i] || gomokuFive(this.plies)) return;
    } else if (i !== PASS && !isLegal(goNow(this.plies, this.size, c), i)) return;
    const l = this.line;
    if (!l) return this.change([...this.plies, { i, c }]);
    if (l.rule === 'renju' && c === BLACK && forbiddenAt(gomokuBoard(this.plies), i)) return nope(this.wrap, t('labBanned'));
    // 正好下在原谱的下一手：顺着原谱往前走，不算另外试下
    if (!this.branch.length && l.plies[l.base + this.at]?.i === i) return this.goTo(this.at + 1);
    this.branchRedo = [];
    this.setBranch([...this.branch, { i, c }], true);
  }

  private undo(): void {
    if (this.line) {
      const last = this.branch.at(-1);
      if (!last) return this.goTo(Math.max(0, this.at - 1));
      this.branchRedo.push(last);
      return this.setBranch(this.branch.slice(0, -1), false);
    }
    if (!this.past.length && !this.plies.length) return;
    this.future.push(this.plies);
    // 重新打开页面后没有"之前的样子"，就一颗一颗往回撤
    this.plies = this.past.pop() ?? this.plies.slice(0, -1);
    this.save();
    this.think();
  }

  private redo(): void {
    if (this.line) {
      const p = this.branchRedo.pop();
      if (p) return this.setBranch([...this.branch, p], true);
      if (!this.branch.length && this.at < this.total) this.goTo(this.at + 1);
      return;
    }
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
    this.freeSize = n;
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
    this.pausing = false;
    this.kata?.cancel();
    if (this.busy) {
      this.worker?.terminate();
      this.worker = null;
    }
    this.busy = false;
  }

  /** 局面变了：停掉旧的，从头算新的 */
  private think(wait = 0, keep = false): void {
    this.stop();
    clearTimeout(this.timer);
    const my = this.token;
    const c = this.color;
    const key = `${this.size}:${c}:${this.plies.map((p) => `${p.i}${p.c === BLACK ? 'b' : 'w'}`).join(',')}`;
    this.failed = false;
    this.wantMove = false;
    const known = this.cache.get(key);
    this.result = known ?? (keep ? this.result : null);
    const over = this.game === 'gomoku' && (!!gomokuFive(this.plies) || this.plies.length >= SIZE * SIZE);
    if (known || over) {
      this.render();
      return;
    }
    this.busy = true;
    if (wait) {
      this.pausing = true;
      this.timer = window.setTimeout(() => {
        this.save();
        const want = this.wantMove;
        this.think();
        if (want && this.busy) this.wantMove = true;
      }, wait);
      this.render();
      return;
    }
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
    } else if (this.deepOn) {
      this.deep!.lab(this.plies, c, on);
    } else {
      this.worker ??= new Worker(new URL('../lab/gomoku-worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<LabResult>) => on(e.data);
      this.worker.onerror = fail;
      this.worker.postMessage({ plies: this.plies, c, rule: this.line?.rule });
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
    const l = this.line;
    this.importBtn.replaceChildren(icon('import'), t('labImport'));
    this.backBtn.textContent = t('labBack');
    this.setEl.hidden = !!l;
    this.curve.el.hidden = !l;
    this.subtitleEl.textContent = l ? t('labVs', { b: l.black ?? t('blackPlayer'), w: l.white ?? t('whitePlayer') }) : t(this.game === 'go' ? 'labSubGo' : 'labSubGomoku');
    document.title = `${t('lab')} · ${t(this.game === 'go' ? 'gameGo' : 'gameGomoku')} · ${t('siteName')}`;

    this.pctB = h('span', { class: 'lab-pct' });
    this.pctW = h('span', { class: 'lab-pct' });
    this.fill = h('span', { class: 'lab-fill' });
    this.verdict = h('span', { class: 'lab-verdict' });
    this.state = h('span', { class: 'lab-state' });
    this.evalEl.replaceChildren(
      h('div', { class: 'lab-row' }, this.pctB, h('div', { class: 'lab-bar', 'aria-hidden': 'true' }, this.fill), this.pctW),
      h('div', { class: 'lab-row' }, this.verdict, this.state, this.deepBtn),
    );

    this.renderDeep();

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
      act('undo', t(l ? 'labPrev' : 'undoTry'), l ? 'prev' : 'undo', () => this.undo()),
      act('redo', t(l ? 'labNext' : 'labRedo'), l ? 'next' : 'redo', () => this.redo()),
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
      l ? act('clear', t('labCloseGame'), 'close', () => this.closeLine()) : act('clear', t('labClear'), 'trash', () => this.clear()),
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
    if (this.line) this.renderCurve();
    this.acts.undo.disabled = this.line ? !this.at && !this.branch.length : !this.past.length && !this.plies.length;
    this.acts.redo.disabled = this.line ? !this.branchRedo.length && (!!this.branch.length || this.at >= this.total) : !this.future.length;
    this.acts.clear.disabled = !this.line && !this.plies.length;
    this.acts.ai.disabled = !this.busy && !this.result?.picks.length;
    this.acts.ai.classList.toggle('on', this.wantMove);
    if (this.acts.own) {
      this.acts.own.classList.toggle('on', this.showOwn);
      this.acts.own.setAttribute('aria-pressed', String(this.showOwn));
    }
  }

  private renderCurve(): void {
    const n = this.total;
    const k = this.rate.reduce<number>((a, p) => a + (p === undefined ? 0 : 1), 0);
    const tried = this.branch.length;
    this.curve.draw({
      n,
      at: this.at,
      rate: Array.from({ length: n + 1 }, (_, i) => this.rate[i]),
      bad: this.bad,
      bottom: [
        tried ? t('labTried', { k: this.at, n: tried }) : t('labAt', { k: this.at, n }),
        tried ? this.backBtn : this.curveBusy ? t('labCurve', { k, n: n + 1 }) : t('labDrag'),
      ],
    });
  }

  private renderEval(won: Color | null): void {
    const r = this.result;
    // 导入的棋：细算的还没出来，先用曲线上的数，拖着走时横条跟着动
    const p = won ? (won === BLACK ? 1 : 0) : (r?.black ?? (this.line && !this.branch.length ? between(this.rate, this.at) : undefined));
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
    if (this.deep) this.renderDeep();
    else this.state.textContent = this.busy && p !== undefined ? t('labRefining') : '';
  }

  private renderList(over: boolean): void {
    const c = this.color;
    const side = c === BLACK ? t('stoneBlack') : t('stoneWhite');
    const picks = over ? [] : (this.result?.picks ?? []);
    this.head.textContent = over ? t(this.line && !this.branch.length ? 'labGameOver' : 'labOver') : this.failed ? t('goAnFailed') : t('labPicks', { side });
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
    const { line: imported, branch } = this;
    const fresh = this.stepped ? last : -1;
    const notes: BoardNote[] = picks.filter((p) => p.move >= 0).map((p) => ({ idx: p.move, kind: picks[0] === p ? 'ring' : 'alt', label: String(picks.indexOf(p) + 1) }));
    if (this.game === 'gomoku') {
      this.board.update({ stones: gomokuBoard(this.plies), last, winLine: line, notes, keepLast: true, turn: line ? null : c, numbers: branchNumbers(branch, gomokuBoard(this.plies)), ...(imported ? { fresh } : {}) });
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
    const taken = !this.stepped ? [] : s.lastTaken.map((idx) => ({ idx, color: (last >= 0 && s.board[last] === BLACK ? WHITE : BLACK) as Color }));
    this.board.update({ stones: s.board, last, fresh, notes, keepLast: true, turn: c, illegal, taken, territory, dead, numbers: branchNumbers(branch, s.board) });
  }
}

const pack = (plies: readonly Ply[]): [number, number][] => plies.map((p) => [p.i, p.c]);

/** 从原谱中间试下的子标上 1、2、3…… */
function branchNumbers(branch: readonly Ply[], stones: ArrayLike<number>): Int16Array | null {
  if (!branch.length) return null;
  const nums = new Int16Array(stones.length);
  branch.forEach((p, k) => {
    if (p.i >= 0 && stones[p.i]) nums[p.i] = k + 1;
  });
  return nums;
}
