// 复盘页的骨架，五子棋（ui/analysis.ts）和完整围棋（go/go-analysis.ts）共用：
// 上面局势曲线，中间棋盘带标注，下面点评卡、着法条、逐手按钮；可以在任意一手上试下。
// 两种棋只各自提供：怎么算、怎么画试下的局面、点评写什么。

import { BoardView, type BoardNote } from './board.ts';
import { h, s } from './dom.ts';
import { icon } from './icons.ts';
import { t } from '../i18n.ts';
import { BLACK, WHITE, colorOfMove, coordName, type Color } from '../game/rules.ts';
import { onSettingsChange } from '../store/settings.ts';
import type { GameSource } from '../modes/game-source.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { openShareSheet } from './share-sheet.ts';
import { tabBar } from './tabbar.ts';

/** 一手的评价（两种棋的点评都有这些） */
export interface ReviewNote {
  /** 第几手，从 0 起 */
  n: number;
  tag: '' | 'good' | 'dubious' | 'bad' | 'miss';
  /** 首选点；没有是负数 */
  best: number;
  /** 下完这手后黑棋的胜率 */
  black: number;
  /** 下的人这手之前、之后的胜率 */
  before: number;
  after: number;
}

export abstract class ReviewScreen<N extends ReviewNote> implements Screen {
  readonly quiet = true;
  get back(): string {
    return this.src.back;
  }
  readonly el: HTMLElement;
  protected readonly board: BoardView;
  protected done = false;
  /** 正在看第几手之后的局面（0 是空盘） */
  protected at: number;
  /** 试下：在 at 的局面上另外摆的子 */
  protected trial: number[] | null = null;
  /** 用户自己翻过手数、或者已经自动跳过一次：不再自动跳 */
  private settled = false;
  private readonly offSettings: () => void;

  private readonly curveEl = h('section', { class: 'an-curve' });
  private readonly cardEl = h('section', { class: 'an-card', 'aria-live': 'polite' });
  private readonly stripEl = h('div', { class: 'an-strip' });
  private readonly navEl = h('nav', { class: 'an-nav', 'aria-label': t('analysis') });
  private readonly titleEl = h('h1', { class: 'title' });

  constructor(
    nav: Navigate,
    protected readonly src: GameSource,
    protected readonly size: number,
  ) {
    this.board = new BoardView(size, {
      onPlay: (i) => {
        if (!this.trial || !this.canTry(i)) return;
        this.trial.push(i);
        this.render();
      },
      confirm: () => false,
    });
    const iconBtn = (name: 'back' | 'share', label: string, click: () => void) =>
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': label, on: { click } }, icon(name));
    this.el = h(
      'main',
      { class: 'game analysis' },
      h('header', { class: 'bar' }, iconBtn('back', t('back'), () => nav(src.back)), this.titleEl, iconBtn('share', t('share'), () => openShareSheet(this.el, src))),
      h(
        'div',
        { class: 'game-body' },
        h('div', { class: 'board-col' }, h('div', { class: 'board-wrap' }, this.board.el)),
        h('div', { class: 'side-col' }, this.curveEl, this.cardEl, this.stripEl, this.navEl),
      ),
      tabBar(src.analysisPath.startsWith('/records') ? 'records' : null, nav),
    );
    this.el.tabIndex = -1;
    this.el.addEventListener('keydown', (e) => {
      if (this.trial) return;
      if (e.key === 'ArrowLeft') this.go(this.at - 1);
      else if (e.key === 'ArrowRight') this.go(this.at + 1);
      else return;
      e.preventDefault();
    });
    this.offSettings = onSettingsChange(() => this.board.applyLook());
    this.at = this.total;
  }

  // ---------- 各棋种自己提供 ----------

  /** 已经算出来的点评，按手数放（还没算到的是空位） */
  protected abstract get notes(): readonly N[];
  /** 开局时黑棋的胜率；还不知道就是 undefined */
  protected abstract get startRate(): number | undefined;
  protected abstract docTitle(): string;
  /** 试下时这个点能不能下 */
  protected abstract canTry(idx: number): boolean;
  /** 画棋盘：trial 不为空时画试下的局面 */
  protected abstract drawTrial(trial: readonly number[]): void;
  protected abstract drawGame(notes: BoardNote[]): void;
  protected abstract tagText(tag: Exclude<N['tag'], ''>): string;
  /** 棋盘上失误那颗子旁边的字 */
  protected abstract badMark(): string;
  /** 点评的正文；«D4» 会标成朱砂色 */
  protected abstract explain(nt: N, played: number): string;
  /** 正文下面的小字 */
  protected footnote(_nt: N): string {
    return '';
  }
  /** 算完以后的小结：每方一行，挑出来的关键几手，末尾说明 */
  protected abstract summary(): { tallies: string[]; keys: N[]; note: string };
  /** 还在算的时候卡片上写什么 */
  protected abstract startText(): string;
  /** 算不出来：说明和重试 */
  protected failure(): { text: string; retry: () => void } | null {
    return null;
  }
  protected progressText(): string {
    return t('analyzing', { n: this.count, total: this.total });
  }
  protected tryDisabled(): boolean {
    return false;
  }
  protected abstract stop(): void;

  // ---------- 公共部分 ----------

  protected get total(): number {
    return this.src.moves.length;
  }

  protected get count(): number {
    return this.notes.filter(Boolean).length;
  }

  protected name(m: number): string {
    return m < 0 ? t('goPass') : coordName(m, this.size);
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    this.stop();
    this.offSettings();
  }

  /** 打开时不停在空盘：有败着就直接跳到第一个败着，没有就看终局 */
  protected jumpToFirstBad(): void {
    if (this.settled) return;
    const nt = this.notes.find((x) => x && isBad(x));
    if (!nt) return;
    this.settled = true;
    this.at = nt.n + 1;
  }

  protected go(n: number): void {
    this.settled = true;
    this.at = Math.max(0, Math.min(this.total, n));
    this.trial = null;
    this.render();
  }

  protected render(): void {
    this.titleEl.textContent = t('analysis');
    document.title = this.docTitle();
    if (this.trial) this.drawTrial(this.trial);
    else this.drawGame(this.boardNotes());
    this.renderCurve();
    this.renderCard();
    this.renderStrip();
    this.renderNav();
  }

  private boardNotes(): BoardNote[] {
    const nt = this.notes[this.at - 1];
    const last = this.src.moves[this.at - 1] ?? -1;
    if (!nt || last < 0) return this.ring(nt, last);
    const out: BoardNote[] = [];
    if (nt.tag === 'good') out.push({ idx: last, kind: 'good', label: t('markGood') });
    else if (nt.tag === 'dubious') out.push({ idx: last, kind: 'dubious', label: t('markDubious') });
    else if (isBad(nt)) out.push({ idx: last, kind: 'bad', label: this.badMark() });
    return [...out, ...this.ring(nt, last)];
  }

  /** 失误时圈出更好的一手 */
  private ring(nt: N | undefined, last: number): BoardNote[] {
    if (!nt || !(isBad(nt) || nt.tag === 'dubious') || nt.best < 0 || nt.best === last || this.occupied(nt.best)) return [];
    return [{ idx: nt.best, kind: 'ring', label: t('markBest') }];
  }

  /** 正在看的局面上，这个点有没有子 */
  protected abstract occupied(idx: number): boolean;

  private renderCurve(): void {
    const w = 342;
    const hgt = 74;
    const n = this.total;
    const xOf = (k: number) => (n ? (k / n) * w : 0);
    const yOf = (p: number) => hgt - p * hgt;
    const pts: [number, number][] = [];
    if (this.startRate !== undefined) pts.push([0, yOf(this.startRate)]);
    for (let k = 1; k <= n && this.notes[k - 1]; k++) pts.push([xOf(k), yOf(this.notes[k - 1].black)]);
    const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'an-curve-svg', role: 'img', 'aria-label': t('curveLabel'), preserveAspectRatio: 'none' });
    svg.append(s('rect', { x: 0, y: 0, width: w, height: hgt, class: 'an-bg' }));
    if (pts.length) {
      const line = pts.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join('');
      svg.append(s('path', { d: `M0 ${hgt}${line}L${pts[pts.length - 1][0].toFixed(1)} ${hgt}Z`, class: 'an-area' }));
    }
    svg.append(s('line', { x1: 0, y1: hgt / 2, x2: w, y2: hgt / 2, class: 'an-mid' }));
    // 失误的位置点一下朱砂
    for (const nt of this.notes) if (nt && isBad(nt)) svg.append(s('circle', { cx: xOf(nt.n + 1), cy: yOf(nt.black), r: 2.6, class: 'an-dot' }));
    const cx = xOf(this.at);
    const cur = this.at === 0 ? this.startRate : this.notes[this.at - 1]?.black;
    svg.append(s('line', { x1: cx, y1: 0, x2: cx, y2: hgt, class: 'an-cursor' }));
    if (cur !== undefined) svg.append(s('circle', { cx, cy: yOf(cur), r: 4.5, class: 'an-knob' }));
    const pick = (e: PointerEvent) => {
      const r = this.curveEl.querySelector('svg')!.getBoundingClientRect();
      if (r.width) this.go(Math.round(((e.clientX - r.left) / r.width) * n));
    };
    svg.addEventListener('pointerdown', (e) => {
      // 每次重画都会换掉这张图，拖动要挂在不变的外框上
      this.curveEl.setPointerCapture(e.pointerId);
      pick(e);
    });
    this.curveEl.onpointermove = (e) => {
      if (this.curveEl.hasPointerCapture(e.pointerId)) pick(e);
    };
    this.curveEl.replaceChildren(
      h('div', { class: 'an-curve-top' }, h('span', { text: t('curveTop') }), h('span', { text: t('curveHint') })),
      svg,
      h('div', { class: 'an-curve-bottom' }, h('span', { text: t('curveBottom') }), h('span', { text: this.done ? t('curveRange', { n }) : this.progressText() })),
    );
  }

  private renderCard(): void {
    const card = (cls: string, ...parts: HTMLElement[]) => {
      this.cardEl.className = `an-card ${cls}`.trim();
      this.cardEl.replaceChildren(...parts);
    };
    const text = (v: string) => h('p', { class: 'an-text' }, ...richText(v));
    if (this.trial) return card('', text(t('tryHint')));
    const fail = this.done ? null : this.failure();
    if (fail) return card('', text(fail.text), h('div', { class: 'an-keys' }, h('button', { type: 'button', class: 'chip', text: t('retry'), on: { click: fail.retry } })));
    if (this.at === 0) return card('summary', ...(this.done ? this.summaryParts() : [text(this.startText()), h('div', { class: 'an-progress' }, h('span', { style: `width:${(this.count / Math.max(1, this.total)) * 100}%` }))]));

    const n = this.at;
    const mv = this.src.moves[n - 1];
    const nt = this.notes[n - 1] as N | undefined;
    const stone = colorOfMove(n - 1) === BLACK ? t('stoneBlack') : t('stoneWhite');
    const head = h('div', { class: 'an-head' }, h('span', { class: 'an-move', text: `${t('moveNo', { n })} · ${stone} ${this.name(mv)}` }));
    if (nt?.tag) head.append(h('span', { class: `an-tag ${nt.tag}`, text: this.tagText(nt.tag as Exclude<N['tag'], ''>) }));
    head.append(h('span', { class: 'an-spacer' }));
    if (!nt) return card('', head, text(this.progressText()));
    head.append(h('span', { class: 'an-rate', text: `${pct(nt.before)} → ${pct(nt.after)}` }));
    const foot = this.footnote(nt);
    card(nt.tag, head, text(this.explain(nt, mv)), ...(foot ? [h('p', { class: 'an-sub', text: foot })] : []));
  }

  private summaryParts(): HTMLElement[] {
    const { tallies, keys, note } = this.summary();
    return [
      ...tallies.map((text) => h('p', { class: 'an-tally', text })),
      h('p', { class: 'an-sub', text: keys.length ? t('keyMoves') : t('noKeyMoves') }),
      ...(keys.length
        ? [
            h(
              'div',
              { class: 'an-keys' },
              ...keys.map((nt) =>
                h(
                  'button',
                  { type: 'button', class: `chip key ${nt.tag}`, on: { click: () => this.go(nt.n + 1) } },
                  `${nt.n + 1} ${this.name(this.src.moves[nt.n])} · ${this.tagText(nt.tag as Exclude<N['tag'], ''>)}`,
                ),
              ),
            ),
          ]
        : []),
      h('p', { class: 'an-note', text: note }),
    ];
  }

  private renderStrip(): void {
    const list = h('div', { class: 'an-strip-list' });
    this.src.moves.forEach((m, i) => {
      const cls = ['mv', this.notes[i]?.tag ?? '', i + 1 === this.at ? 'cur' : ''].filter(Boolean).join(' ');
      list.append(h('button', { type: 'button', class: cls, text: `${i + 1} ${this.name(m)}`, on: { click: () => this.go(i + 1) } }));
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
    const textBtn = (cls: string, text: string, disabled: boolean, click: () => void) => h('button', { type: 'button', class: `btn ${cls}`, text, disabled, on: { click } });
    const { trial } = this;
    this.navEl.className = trial ? 'an-nav trying' : 'an-nav';
    if (trial) {
      this.navEl.replaceChildren(
        textBtn('line-btn', t('undoTry'), !trial.length, () => {
          trial.pop();
          this.render();
        }),
        textBtn('seal-btn', t('exitTry'), false, () => this.go(this.at)),
      );
      return;
    }
    this.navEl.replaceChildren(
      btn('first', t('first'), 0, 'line-btn'),
      btn('prev', t('prev'), this.at - 1, 'line-btn'),
      btn('next', t('next'), this.at + 1, 'ink-btn'),
      textBtn('seal-btn', t('tryMoves'), this.tryDisabled(), () => {
        this.trial = [];
        this.render();
      }),
    );
  }

  /** 试下的子标上 1、2、3…… */
  protected trialNumbers(trial: readonly number[], stones: ArrayLike<number>): Int16Array | null {
    if (!trial.length) return null;
    const nums = new Int16Array(this.size * this.size);
    trial.forEach((m, k) => {
      if (stones[m]) nums[m] = k + 1;
    });
    return nums;
  }
}

export const BOTH: readonly Color[] = [BLACK, WHITE];

const isBad = (nt: ReviewNote): boolean => nt.tag === 'bad' || nt.tag === 'miss';

const pct = (p: number): string => `${Math.round(p * 100)}%`;

/** «D4» 变成朱砂色的坐标 */
function richText(text: string): (string | HTMLElement)[] {
  // 按 «…» 切开：奇数段是坐标
  return text.split(/«([^»]+)»/).map((part, i) => (i % 2 ? h('span', { class: 'an-pt', text: part }) : part));
}
