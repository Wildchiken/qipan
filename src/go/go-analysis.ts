// 完整围棋的复盘分析：和五子棋的复盘同一个样子（局势曲线、棋盘标注、点评卡、着法条、逐手按钮、试下），
// 分析用 KataGo：每个局面估一次胜率、目差和首选点，边算边画；算完存在本机。

import { BoardView, type BoardNote } from '../ui/board.ts';
import { h, s } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { t } from '../i18n.ts';
import { BLACK, WHITE, coordName, type Color } from '../game/rules.ts';
import { onSettingsChange } from '../store/settings.ts';
import { sideName, type GameSource } from '../modes/game-source.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { openShareSheet } from '../ui/share-sheet.ts';
import { tabBar } from '../ui/tabbar.ts';
import { KataClient } from './katago/client.ts';
import type { GoStep } from './katago/engine.ts';
import { PASS, cloneGo, isLegal, playGo, type GoState } from './rules.ts';
import { GoTimeline, goReplayPosition } from './view.ts';
import { cachedGoAnalysis, moverOf, noteFor, saveGoAnalysis, tallyGo, type GoAnalysis, type GoNote, type GoTag } from './analysis.ts';

const TAG_TEXT: Record<Exclude<GoTag, ''>, () => string> = {
  good: () => t('tagGood'),
  dubious: () => t('tagDubious'),
  bad: () => t('goTagBad'),
};

export class GoAnalysisScreen implements Screen {
  readonly el: HTMLElement;
  private readonly board: BoardView;
  private readonly src: GameSource;
  private readonly size: number;
  private readonly tl: GoTimeline;
  private readonly posAt: ReturnType<typeof goReplayPosition>;
  private analysis: GoAnalysis;
  private steps: GoStep[] = [];
  private done: boolean;
  private kata: KataClient | null = null;
  /** 第一次要下载模型：下载进度，0…1；null 表示不在下载 */
  private loading: number | null = null;
  private failed = false;
  /** 正在看第几手之后的局面（0 是空盘） */
  private at = 0;
  /** 试下：在 at 的局面上另外摆的子 */
  private trial: number[] | null = null;
  private moved = false;
  private jumped = false;
  private readonly offSettings: () => void;

  private readonly curveEl = h('section', { class: 'an-curve' });
  private readonly cardEl = h('section', { class: 'an-card', 'aria-live': 'polite' });
  private readonly stripEl = h('div', { class: 'an-strip' });
  private readonly navEl = h('nav', { class: 'an-nav', 'aria-label': t('analysis') });
  private readonly titleEl = h('h1', { class: 'title' });

  constructor(nav: Navigate, src: GameSource) {
    this.src = src;
    this.size = src.go?.size ?? 19;
    this.tl = new GoTimeline(this.size);
    this.tl.setMoves(src.moves);
    this.posAt = goReplayPosition(src.moves, this.size, src.dead);
    this.board = new BoardView(this.size, { onPlay: (i) => this.tryPlay(i), confirm: () => false });
    const cached = cachedGoAnalysis(src.moves, this.size);
    this.analysis = cached ?? { v: 1, size: this.size, start: 0.5, startLead: 0, notes: [] };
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
    this.at = this.total;
    this.jumpToFirstBad();
    if (!this.done) this.start();
    this.render();
  }

  private start(): void {
    const kata = new KataClient();
    this.kata = kata;
    this.failed = false;
    this.steps = [];
    kata
      .analyze(
        this.src.moves,
        this.size,
        0,
        (st) => this.onStep(st),
        (loaded, total) => {
          this.loading = Math.min(1, loaded / total);
          this.render();
        },
      )
      .then(() => {
        if (this.kata !== kata) return;
        this.loading = null;
        if (this.analysis.notes.filter(Boolean).length === this.total) {
          this.done = true;
          saveGoAnalysis(this.src.moves, this.analysis);
        }
        this.render();
      })
      .catch(() => {
        if (this.kata !== kata) return;
        this.loading = null;
        this.failed = true;
        this.render();
      });
  }

  private onStep(st: GoStep): void {
    this.loading = null;
    this.steps[st.k] = st;
    if (st.k === 0) {
      this.analysis.start = st.black;
      this.analysis.startLead = st.blackLead;
    } else {
      const prev = this.steps[st.k - 1];
      if (prev) this.analysis.notes[st.k - 1] = noteFor(this.src.moves, st.k - 1, prev, st, this.size);
    }
    this.jumpToFirstBad();
    this.render();
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    this.kata?.dispose();
    this.kata = null;
    this.offSettings();
  }

  private get total(): number {
    return this.src.moves.length;
  }

  private get count(): number {
    return this.analysis.notes.filter(Boolean).length;
  }

  private jumpToFirstBad(): void {
    if (this.moved || this.jumped) return;
    const nt = this.analysis.notes.find((x) => x && x.tag === 'bad');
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

  /** 试下的局面：at 的局面上再摆 trial */
  private trialState(): GoState {
    const st = cloneGo(this.tl.at(this.at));
    for (const m of this.trial ?? []) playGo(st, m);
    return st;
  }

  private tryPlay(idx: number): void {
    if (!this.trial) return;
    const st = this.trialState();
    if (!isLegal(st, idx)) return;
    this.trial.push(idx);
    this.render();
  }

  private note(n: number): GoNote | undefined {
    return n >= 1 ? this.analysis.notes[n - 1] : undefined;
  }

  private name(m: number): string {
    return m === PASS ? t('goPass') : coordName(m, this.size);
  }

  // ---------- 画 ----------

  private render(): void {
    this.titleEl.textContent = t('analysis');
    document.title = `${t('analysis')} · ${t('gameGo')} · ${t('siteName')}`;
    this.renderBoard();
    this.renderCurve();
    this.renderCard();
    this.renderStrip();
    this.renderNav();
  }

  private renderBoard(): void {
    if (this.trial) {
      const st = this.trialState();
      const illegal: number[] = [];
      for (let i = 0; i < st.board.length; i++) if (!st.board[i] && !isLegal(st, i)) illegal.push(i);
      const nums = new Int16Array(this.size * this.size);
      this.trial.forEach((m, k) => {
        if (st.board[m]) nums[m] = k + 1;
      });
      const last = this.trial.length ? this.trial[this.trial.length - 1] : -1;
      this.board.update({ stones: st.board, last, numbers: this.trial.length ? nums : null, turn: st.toMove as Color, illegal, fresh: last });
      return;
    }
    const pos = this.posAt(this.at);
    const last = this.at > 0 ? this.src.moves[this.at - 1] : -1;
    const notes: BoardNote[] = [];
    const nt = this.note(this.at);
    if (nt && last >= 0) {
      if (nt.tag === 'good') notes.push({ idx: last, kind: 'good', label: t('markGood') });
      else if (nt.tag === 'dubious') notes.push({ idx: last, kind: 'dubious', label: t('markDubious') });
      else if (nt.tag === 'bad') notes.push({ idx: last, kind: 'bad', label: t('goMarkBad') });
    }
    if (nt && (nt.tag === 'dubious' || nt.tag === 'bad') && nt.best >= 0 && nt.best !== last && !pos.stones[nt.best]) {
      notes.push({ idx: nt.best, kind: 'ring', label: t('markBest') });
    }
    this.board.update({
      stones: pos.stones,
      last,
      numbers: null,
      notes,
      turn: null,
      taken: pos.taken ?? null,
      fresh: -1,
      territory: pos.territory ?? null,
      dead: pos.dead ?? null,
    });
  }

  private renderCurve(): void {
    const w = 342;
    const hgt = 74;
    const n = this.total;
    const pts: [number, number][] = [];
    const xOf = (k: number) => (n ? (k / n) * w : 0);
    const yOf = (p: number) => hgt - p * hgt;
    const started = this.count > 0 || this.done || this.steps[0];
    if (started) pts.push([0, yOf(this.analysis.start)]);
    for (let k = 1; k <= n; k++) {
      const nt = this.analysis.notes[k - 1];
      if (!nt) break;
      pts.push([xOf(k), yOf(nt.black)]);
    }
    const svg = s('svg', { viewBox: `0 0 ${w} ${hgt}`, class: 'an-curve-svg', role: 'img', 'aria-label': t('curveLabel'), preserveAspectRatio: 'none' });
    svg.append(s('rect', { x: 0, y: 0, width: w, height: hgt, class: 'an-bg' }));
    if (pts.length) {
      let d = `M0 ${hgt}`;
      for (const [x, y] of pts) d += `L${x.toFixed(1)} ${y.toFixed(1)}`;
      d += `L${pts[pts.length - 1][0].toFixed(1)} ${hgt}Z`;
      svg.append(s('path', { d, class: 'an-area' }));
    }
    svg.append(s('line', { x1: 0, y1: hgt / 2, x2: w, y2: hgt / 2, class: 'an-mid' }));
    this.analysis.notes.forEach((nt) => {
      if (nt?.tag === 'bad') svg.append(s('circle', { cx: xOf(nt.n + 1), cy: yOf(nt.black), r: 2.6, class: 'an-dot' }));
    });
    const cx = xOf(this.at);
    const cur = this.at === 0 ? (started ? this.analysis.start : undefined) : this.note(this.at)?.black;
    svg.append(s('line', { x1: cx, y1: 0, x2: cx, y2: hgt, class: 'an-cursor' }));
    if (cur !== undefined) svg.append(s('circle', { cx, cy: yOf(cur), r: 4.5, class: 'an-knob' }));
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
    let bottom: string;
    if (this.done) bottom = t('curveRange', { n });
    else if (this.failed) bottom = t('kataFailed');
    else if (this.loading !== null) bottom = t('kataLoading', { p: Math.round(this.loading * 100) });
    else bottom = t('analyzing', { n: this.count, total: n });
    this.curveEl.replaceChildren(
      h('div', { class: 'an-curve-top' }, h('span', { text: t('curveTop') }), h('span', { text: t('curveHint') })),
      svg,
      h('div', { class: 'an-curve-bottom' }, h('span', { text: t('curveBottom') }), h('span', { text: bottom })),
    );
  }

  private leadText(lead: number): string {
    const r = Math.round(Math.abs(lead) * 2) / 2;
    if (r < 1) return t('goLeadEven');
    const n = Number.isInteger(r) ? r : r.toFixed(1);
    return lead > 0 ? t('goLeadB', { n }) : t('goLeadW', { n });
  }

  private renderCard(): void {
    if (this.trial) {
      this.cardEl.className = 'an-card';
      this.cardEl.replaceChildren(h('p', { class: 'an-text', text: t('tryHint') }));
      return;
    }
    if (this.failed && !this.done) {
      this.cardEl.className = 'an-card';
      this.cardEl.replaceChildren(
        h('p', { class: 'an-text', text: t('goAnFailed') }),
        h('div', { class: 'an-keys' }, h('button', { type: 'button', class: 'chip', text: t('retry'), on: { click: () => this.start() } })),
      );
      return;
    }
    if (this.at === 0) {
      this.cardEl.className = 'an-card summary';
      const parts: HTMLElement[] = [];
      if (this.done) {
        for (const c of [BLACK, WHITE] as Color[]) {
          const k = tallyGo(this.analysis, c);
          parts.push(h('p', { class: 'an-tally', text: t('goAnSummary', { side: sideName(this.src, c), good: k.good, dubious: k.dubious, bad: k.bad }) }));
        }
        // 关键几手：恶手按胜率掉得多的排在前面，再加上好棋
        const bad = this.analysis.notes.filter((nt) => nt.tag === 'bad').sort((a, b) => b.before - b.after - (a.before - a.after));
        const good = this.analysis.notes.filter((nt) => nt.tag === 'good');
        const keys = [...bad.slice(0, 7), ...good.slice(0, Math.max(0, 10 - Math.min(7, bad.length)))].sort((a, b) => a.n - b.n);
        parts.push(h('p', { class: 'an-sub', text: keys.length ? t('keyMoves') : t('noKeyMoves') }));
        if (keys.length) {
          parts.push(
            h(
              'div',
              { class: 'an-keys' },
              ...keys.map((nt) =>
                h(
                  'button',
                  { type: 'button', class: `chip key ${nt.tag}`, on: { click: () => this.go(nt.n + 1) } },
                  `${nt.n + 1} ${this.name(this.src.moves[nt.n])} · ${TAG_TEXT[nt.tag as Exclude<GoTag, ''>]()}`,
                ),
              ),
            ),
          );
        }
        parts.push(h('p', { class: 'an-note', text: t('goAnNote') }));
      } else {
        const text = this.loading !== null ? t('goAnLoading', { p: Math.round(this.loading * 100) }) : t('goAnStart');
        parts.push(h('p', { class: 'an-text', text }));
        parts.push(h('div', { class: 'an-progress' }, h('span', { style: `width:${(this.count / Math.max(1, this.total)) * 100}%` })));
      }
      this.cardEl.replaceChildren(...parts);
      return;
    }

    const n = this.at;
    const mv = this.src.moves[n - 1];
    const c = moverOf(n - 1);
    const nt = this.note(n);
    const head = h('div', { class: 'an-head' }, h('span', { class: 'an-move', text: `${t('moveNo', { n })} · ${c === BLACK ? t('stoneBlack') : t('stoneWhite')} ${this.name(mv)}` }));
    if (nt?.tag) head.append(h('span', { class: `an-tag ${nt.tag}`, text: TAG_TEXT[nt.tag]() }));
    head.append(h('span', { class: 'an-spacer' }));
    if (nt) head.append(h('span', { class: 'an-rate', text: `${pct(nt.before)} → ${pct(nt.after)}` }));
    this.cardEl.className = `an-card ${nt?.tag ?? ''}`;
    const body: HTMLElement[] = [];
    if (!nt) body.push(h('p', { class: 'an-text', text: t('analyzing', { n: this.count, total: this.total }) }));
    else {
      body.push(h('p', { class: 'an-text' }, ...richText(this.explain(nt, mv))));
      body.push(h('p', { class: 'an-sub', text: this.leadText(nt.blackLead) }));
    }
    this.cardEl.replaceChildren(head, ...body);
  }

  private explain(nt: GoNote, played: number): string {
    const best = nt.best === PASS ? `«${t('goPass')}»` : `«${coordName(nt.best, this.size)}»`;
    if (played === PASS && nt.best !== PASS && (nt.tag === 'bad' || nt.tag === 'dubious')) return t('goAnPassEarly', { best });
    if (nt.tag === 'bad') return t('goAnBad', { best });
    if (nt.tag === 'dubious') return t('goAnDubious', { best });
    if (nt.tag === 'good') return t('goAnGood');
    return nt.best === played ? t('whySame') : t('whyFine', { best });
  }

  private renderStrip(): void {
    const list = h('div', { class: 'an-strip-list' });
    this.src.moves.forEach((m, i) => {
      const nt = this.analysis.notes[i];
      const cls = ['mv', nt?.tag ?? '', i + 1 === this.at ? 'cur' : ''].filter(Boolean).join(' ');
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

/** «D4» 变成朱砂色的坐标 */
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
