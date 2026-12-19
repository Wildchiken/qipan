// 复盘分析页（设计稿"复盘分析"）：上面是局势曲线，中间棋盘带标注，下面一张点评卡、
// 着法条和逐手按钮。分析在后台线程里一手一手算，曲线会边算边长出来；算完存在本机。
// "试下"可以在任意一手的局面上自己摆别的走法，不改棋谱。

import { BoardView, stonesFromMoves, type BoardNote } from './board.ts';
import { h, s } from './dom.ts';
import { icon } from './icons.ts';
import { t } from '../i18n.ts';
import { BLACK, SIZE, WHITE, colorOfMove, coordName, fiveThrough, forbiddenPoints, legalFor, replay, type Color, type Rule } from '../game/rules.ts';
import { tally, type GameAnalysis, type MoveNote, type NoteTag } from '../ai/analysis.ts';
import type { AnalysisMessage, AnalysisRequest } from '../ai/analysis-worker.ts';
import { cachedAnalysis, saveAnalysis } from '../store/analysis-cache.ts';
import { onSettingsChange } from '../store/settings.ts';
import { sideName, type GameSource } from '../modes/game-source.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { openShareSheet } from './share-sheet.ts';
import { tabBar } from './tabbar.ts';

const TAG_TEXT: Record<Exclude<NoteTag, ''>, () => string> = {
  good: () => t('tagGood'),
  dubious: () => t('tagDubious'),
  bad: () => t('tagBad'),
  miss: () => t('tagMiss'),
};

export class AnalysisScreen implements Screen {
  readonly el: HTMLElement;
  private readonly board: BoardView;
  private readonly src: GameSource;
  private analysis: GameAnalysis;
  private done: boolean;
  private worker: Worker | null = null;
  /** 正在看第几手之后的局面（0 是空盘） */
  private at = 0;
  /** 试下：在 at 的局面上另外摆的子 */
  private trial: number[] | null = null;
  /** 用户自己翻过手数以后就不再自动跳 */
  private moved = false;
  private readonly offSettings: () => void;

  private readonly curveEl = h('section', { class: 'an-curve' });
  private readonly cardEl = h('section', { class: 'an-card', 'aria-live': 'polite' });
  private readonly stripEl = h('div', { class: 'an-strip' });
  private readonly navEl = h('nav', { class: 'an-nav', 'aria-label': t('analysis') });
  private readonly titleEl = h('h1', { class: 'title' });

  constructor(
    nav: Navigate,
    src: GameSource,
  ) {
    this.src = src;
    this.board = new BoardView(SIZE, { onPlay: (i) => this.tryPlay(i), confirm: () => false });
    const cached = cachedAnalysis(src.moves, src.rule);
    this.analysis = cached ?? { v: 1, start: 0.5, notes: [] };
    this.done = !!cached;

    const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => nav(src.back) } }, icon('back'));
    const share = h(
      'button',
      { class: 'icon-btn', type: 'button', 'aria-label': t('share'), on: { click: () => openShareSheet(this.el, this.src) } },
      icon('share'),
    );
    this.el = h(
      'main',
      { class: 'game analysis' },
      h('header', { class: 'bar' }, back, this.titleEl, share),
      h(
        'div',
        { class: 'game-body' },
        h('div', { class: 'board-col' }, h('div', { class: 'board-wrap' }, this.board.el)),
        h('div', { class: 'side-col' }, this.curveEl, this.cardEl, this.stripEl, this.navEl),
      ),
    );
    this.el.append(tabBar(src.analysisPath.startsWith('/records') ? 'records' : null, nav));
    this.el.tabIndex = -1;
    this.el.addEventListener('keydown', (e) => {
      if (this.trial) return;
      if (e.key === 'ArrowLeft') this.go(this.at - 1);
      else if (e.key === 'ArrowRight') this.go(this.at + 1);
      else return;
      e.preventDefault();
    });
    this.offSettings = onSettingsChange(() => this.board.applyLook());
    // 打开时不停在空盘：有败着就直接跳到第一个败着，没有就看终局
    this.at = this.total;
    this.jumpToFirstBad();
    if (!this.done) this.start();
    this.render();
  }

  private start(): void {
    const w = new Worker(new URL('../ai/analysis-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<AnalysisMessage>) => {
      const m = e.data;
      if (m.type === 'note') {
        this.analysis.start = m.start;
        this.analysis.notes[m.note.n] = m.note;
        this.jumpToFirstBad();
      } else {
        this.done = true;
        saveAnalysis(this.src.moves, this.analysis, this.src.rule);
        w.terminate();
        this.worker = null;
      }
      this.render();
    };
    const req: AnalysisRequest = { moves: [...this.src.moves], rule: this.src.rule, openEnd: this.src.openEnd };
    w.postMessage(req);
    this.worker = w;
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.offSettings();
  }

  private get total(): number {
    return this.src.moves.length;
  }

  private jumped = false;

  private jumpToFirstBad(): void {
    if (this.moved || this.jumped) return;
    const nt = this.analysis.notes.find((x) => x && (x.tag === 'bad' || x.tag === 'miss'));
    if (!nt) return;
    this.jumped = true;
    this.at = nt.n + 1;
  }

  private go(n: number): void {
    this.moved = true;
    this.at = Math.max(0, Math.min(this.total, n));
    this.trial = null;
    this.render();
  }

  private tryPlay(idx: number): void {
    if (!this.trial) return;
    const moves = [...this.src.moves.slice(0, this.at), ...this.trial];
    const { board, result } = safeReplay(moves, this.src.rule);
    if (result || !legalFor(board, idx, colorOfMove(moves.length), this.src.rule)) return;
    this.trial.push(idx);
    this.render();
  }

  private note(n: number): MoveNote | undefined {
    return n >= 1 ? this.analysis.notes[n - 1] : undefined;
  }

  // ---------- 画 ----------

  private render(): void {
    this.titleEl.textContent = t('analysis');
    document.title = `${t('analysis')} · ${t('siteName')}`;
    this.renderBoard();
    this.renderCurve();
    this.renderCard();
    this.renderStrip();
    this.renderNav();
  }

  private renderBoard(): void {
    const base = this.src.moves.slice(0, this.at);
    if (this.trial) {
      const moves = [...base, ...this.trial];
      const { board, result } = safeReplay(moves, this.src.rule);
      const last = moves[moves.length - 1] ?? -1;
      const banned = !result && this.src.rule === 'renju' && colorOfMove(moves.length) === BLACK ? forbiddenPoints(board) : undefined;
      const nums = new Int16Array(SIZE * SIZE);
      this.trial.forEach((m, k) => (nums[m] = k + 1));
      this.board.update({
        stones: board,
        last,
        winLine: result?.reason === 'five' ? result.line : null,
        numbers: this.trial.length ? nums : null,
        turn: result ? null : colorOfMove(moves.length),
        banned,
      });
      return;
    }
    const stones = stonesFromMoves(this.src.moves, this.at, SIZE);
    const last = this.at > 0 ? this.src.moves[this.at - 1] : -1;
    const notes: BoardNote[] = [];
    const nt = this.note(this.at);
    if (nt && last >= 0) {
      if (nt.tag === 'good') notes.push({ idx: last, kind: 'good', label: t('markGood') });
      else if (nt.tag === 'dubious') notes.push({ idx: last, kind: 'dubious', label: t('markDubious') });
      else if (nt.tag === 'bad' || nt.tag === 'miss') notes.push({ idx: last, kind: 'bad', label: t('markBad') });
      if ((nt.tag === 'dubious' || nt.tag === 'bad' || nt.tag === 'miss') && nt.best >= 0 && nt.best !== last && !stones[nt.best]) {
        notes.push({ idx: nt.best, kind: 'ring', label: t('markBest') });
      }
    }
    const win = this.at === this.total && last >= 0 ? fiveThrough(stones, last, SIZE, this.src.rule) : null;
    this.board.update({ stones, last, winLine: win, numbers: null, notes, turn: null });
  }

  private renderCurve(): void {
    const w = 342;
    const hgt = 74;
    const n = this.total;
    const pts: [number, number][] = [];
    const xOf = (k: number) => (n ? (k / n) * w : 0);
    const yOf = (p: number) => hgt - p * hgt;
    if (this.analysis.notes.length || this.done) pts.push([0, yOf(this.analysis.start)]);
    for (let k = 1; k <= n; k++) {
      const nt = this.analysis.notes[k - 1];
      if (!nt) break;
      pts.push([xOf(k), yOf(nt.black)]);
    }
    const svg = s('svg', {
      viewBox: `0 0 ${w} ${hgt}`,
      class: 'an-curve-svg',
      role: 'img',
      'aria-label': t('curveLabel'),
      preserveAspectRatio: 'none',
    });
    svg.append(s('rect', { x: 0, y: 0, width: w, height: hgt, class: 'an-bg' }));
    if (pts.length) {
      let d = `M0 ${hgt}`;
      for (const [x, y] of pts) d += `L${x.toFixed(1)} ${y.toFixed(1)}`;
      d += `L${pts[pts.length - 1][0].toFixed(1)} ${hgt}Z`;
      svg.append(s('path', { d, class: 'an-area' }));
    }
    svg.append(s('line', { x1: 0, y1: hgt / 2, x2: w, y2: hgt / 2, class: 'an-mid' }));
    // 失误的位置点一下朱砂
    this.analysis.notes.forEach((nt) => {
      if (nt && (nt.tag === 'bad' || nt.tag === 'miss')) {
        svg.append(s('circle', { cx: xOf(nt.n + 1), cy: yOf(nt.black), r: 2.6, class: 'an-dot' }));
      }
    });
    const cx = xOf(this.at);
    const cur = this.at === 0 ? this.analysis.start : this.note(this.at)?.black;
    svg.append(s('line', { x1: cx, y1: 0, x2: cx, y2: hgt, class: 'an-cursor' }));
    if (cur !== undefined && (this.at > 0 || pts.length)) {
      svg.append(s('circle', { cx, cy: yOf(cur), r: 4.5, class: 'an-knob' }));
    }
    const pick = (e: PointerEvent) => {
      const r = svg.getBoundingClientRect();
      if (!r.width) return;
      this.go(Math.round(((e.clientX - r.left) / r.width) * n));
    };
    svg.addEventListener('pointerdown', (e) => {
      svg.setPointerCapture(e.pointerId);
      pick(e);
    });
    svg.addEventListener('pointermove', (e) => {
      if (e.buttons) pick(e);
    });
    this.curveEl.replaceChildren(
      h('div', { class: 'an-curve-top' }, h('span', { text: t('curveTop') }), h('span', { text: t('curveHint') })),
      svg,
      h(
        'div',
        { class: 'an-curve-bottom' },
        h('span', { text: t('curveBottom') }),
        h('span', { text: this.done ? t('curveRange', { n }) : t('analyzing', { n: this.analysis.notes.filter(Boolean).length, total: n }) }),
      ),
    );
  }

  private renderCard(): void {
    if (this.trial) {
      this.cardEl.className = 'an-card';
      this.cardEl.replaceChildren(h('p', { class: 'an-text', text: t('tryHint') }));
      return;
    }
    if (this.at === 0) {
      this.cardEl.className = 'an-card summary';
      const parts: (HTMLElement | null)[] = [];
      if (this.done) {
        for (const c of [BLACK, WHITE] as Color[]) {
          const k = tally(this.analysis, c);
          const who = sideName(this.src, c);
          parts.push(
            h('p', {
              class: 'an-tally',
              text: t('analysisSummary', { side: who, good: k.good, dubious: k.dubious, bad: k.bad }) + (k.miss ? t('analysisMissed', { miss: k.miss }) : ''),
            }),
          );
        }
        const keys = this.analysis.notes.filter((nt) => nt.tag === 'bad' || nt.tag === 'miss' || nt.tag === 'good');
        parts.push(h('p', { class: 'an-sub', text: keys.length ? t('keyMoves') : t('noKeyMoves') }));
        if (keys.length) {
          parts.push(
            h(
              'div',
              { class: 'an-keys' },
              ...keys.slice(0, 10).map((nt) =>
                h(
                  'button',
                  { type: 'button', class: `chip key ${nt.tag}`, on: { click: () => this.go(nt.n + 1) } },
                  `${nt.n + 1} ${coordName(this.src.moves[nt.n])} · ${TAG_TEXT[nt.tag as Exclude<NoteTag, ''>]()}`,
                ),
              ),
            ),
          );
        }
        parts.push(h('p', { class: 'an-note', text: t('analysisNote') }));
      } else {
        parts.push(h('p', { class: 'an-text', text: t('analysisStart') }));
        parts.push(h('div', { class: 'an-progress' }, h('span', { style: `width:${(this.analysis.notes.filter(Boolean).length / Math.max(1, this.total)) * 100}%` })));
      }
      this.cardEl.replaceChildren(...parts.filter((p): p is HTMLElement => !!p));
      return;
    }

    const n = this.at;
    const mv = this.src.moves[n - 1];
    const c = colorOfMove(n - 1);
    const nt = this.note(n);
    const head = h(
      'div',
      { class: 'an-head' },
      h('span', { class: 'an-move', text: `${t('moveNo', { n })} · ${c === BLACK ? t('stoneBlack') : t('stoneWhite')} ${coordName(mv)}` }),
    );
    if (nt?.tag) head.append(h('span', { class: `an-tag ${nt.tag}`, text: TAG_TEXT[nt.tag]() }));
    head.append(h('span', { class: 'an-spacer' }));
    if (nt) head.append(h('span', { class: 'an-rate', text: `${pct(nt.before)} → ${pct(nt.after)}` }));
    this.cardEl.className = `an-card ${nt?.tag ?? ''}`;
    let text: string;
    if (!nt) text = t('analyzing', { n: this.analysis.notes.filter(Boolean).length, total: this.total });
    else text = explain(nt, mv, n === this.total && this.src.result?.reason === 'five');
    this.cardEl.replaceChildren(head, h('p', { class: 'an-text' }, ...richText(text)));
  }

  private renderStrip(): void {
    const list = h('div', { class: 'an-strip-list' });
    this.src.moves.forEach((m, i) => {
      const nt = this.analysis.notes[i];
      const cls = ['mv', nt?.tag ?? '', i + 1 === this.at ? 'cur' : ''].filter(Boolean).join(' ');
      list.append(h('button', { type: 'button', class: cls, text: `${i + 1} ${coordName(m)}`, on: { click: () => this.go(i + 1) } }));
    });
    this.stripEl.replaceChildren(list);
    const cur = list.querySelector<HTMLElement>('.cur');
    if (cur) list.scrollLeft = cur.offsetLeft - list.clientWidth / 2 + cur.offsetWidth / 2;
  }

  private renderNav(): void {
    const btn = (name: 'first' | 'prev' | 'next', title: string, to: number, cls: string) =>
      h(
        'button',
        { type: 'button', class: `btn ${cls}`, 'aria-label': title, title, disabled: to === this.at || to < 0 || to > this.total, on: { click: () => this.go(to) } },
        icon(name),
      );
    if (this.trial) {
      this.navEl.className = 'an-nav trying';
      this.navEl.replaceChildren(
        h('button', {
          type: 'button',
          class: 'btn line-btn',
          text: t('undoTry'),
          disabled: !this.trial.length,
          on: {
            click: () => {
              this.trial?.pop();
              this.render();
            },
          },
        }),
        h('button', { type: 'button', class: 'btn seal-btn', text: t('exitTry'), on: { click: () => this.go(this.at) } }),
      );
      return;
    }
    this.navEl.className = 'an-nav';
    this.navEl.replaceChildren(
      btn('first', t('first'), 0, 'line-btn'),
      btn('prev', t('prev'), this.at - 1, 'line-btn'),
      btn('next', t('next'), this.at + 1, 'ink-btn'),
      h('button', {
        type: 'button',
        class: 'btn seal-btn',
        text: t('tryMoves'),
        disabled: this.at === this.total && !!this.src.result && this.src.result.reason === 'five',
        on: {
          click: () => {
            this.trial = [];
            this.render();
          },
        },
      }),
    );
  }
}

function pct(p: number): string {
  return `${Math.round(p * 100)}%`;
}

function safeReplay(moves: number[], rule: Rule) {
  try {
    return replay(moves, SIZE, rule);
  } catch {
    return { board: stonesFromMoves(moves, moves.length, SIZE), result: null };
  }
}

/** 点评文字：推荐点用朱砂色标出 */
function explain(nt: MoveNote, played: number, endsFive: boolean): string {
  const best = nt.best >= 0 ? `«${coordName(nt.best)}»` : '';
  if (endsFive) return t('whyEnd');
  switch (nt.why) {
    case 'missFive':
      return t('whyMissFive', { best });
    case 'missOpenFour':
      return t('whyMissOpenFour', { best });
    case 'miss43':
      return t('whyMiss43', { best });
    case 'missVcf':
      return t('whyMissVcf', { best });
    case 'noBlockFive':
      return t('whyNoBlockFive', { best });
    case 'noBlockThree':
      return t('whyNoBlockThree', { best });
    case 'better':
      return t('whyBetter', { best });
    case 'startVcf':
      return t('whyStartVcf');
    case 'onlyMove':
      return t('whyOnlyMove');
    default:
      return nt.best === played || nt.best < 0 ? t('whySame') : t('whyFine', { best });
  }
}

/** «H8» 变成朱砂色的坐标 */
function richText(text: string): (string | HTMLElement)[] {
  const out: (string | HTMLElement)[] = [];
  const re = /«([^»]+)»/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    out.push(text.slice(last, m.index));
    out.push(h('span', { class: 'an-pt', text: m[1] }));
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}

