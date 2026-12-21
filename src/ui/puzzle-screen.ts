// 做题页：每日一题和题库共用。黑先，玩家落子后白棋自动应；
// 下错了不罚，棋子退回去重下；"提示一下"圈出下一手，"看答案"把剩下的手顺自动摆完。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { BoardView, type BoardNote } from './board.ts';
import { tabBar } from './tabbar.ts';
import { emptyState } from './empty.ts';
import { playCapture, playResult } from './sound.ts';
import { getLang, t } from '../i18n.ts';
import { settings } from '../store/settings.ts';
import { dailyDone, isSolved, markSolved, solvedIds, streak } from '../store/puzzles.ts';
import { chapterOf, dailyPuzzle, dayKey, loadPuzzles, type Puzzle } from '../puzzles/data.ts';
import { PuzzleSession } from '../puzzles/session.ts';
import type { Navigate, Screen } from '../modes/types.ts';

const STEP_WORDS = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九'];

export function stepsText(n: number): string {
  return t('pzWithin', { n: getLang() === 'zh' ? (STEP_WORDS[n] ?? String(n)) : n });
}

export function puzzleGoal(p: Puzzle): string {
  if (p.kind === 'defend') return t('pzGoalDefend');
  if (p.kind === 'escape') return t('pzGoalEscape', { n: p.count ?? 1 });
  return p.game === 'gomoku' ? t('pzGoalGomoku') : t('pzGoalGo', { n: p.count ?? 1 });
}

/** 大标题：黑先胜 / 黑先防 / 黑先吃 / 黑先逃 */
export function puzzleTitle(p: Puzzle): string {
  return t(p.kind === 'defend' ? 'pzTitleDefend' : p.kind === 'escape' ? 'pzTitleEscape' : p.game === 'gomoku' ? 'pzTitleGomoku' : 'pzTitleGo');
}

/** 几手：防守、逃子题只下一手 */
export function movesText(p: Puzzle): string {
  return p.moves === 1 && p.kind !== 'vcf' && p.kind !== 'capture' ? t('pzOneMove') : stepsText(p.moves);
}

export function levelText(l: number): string {
  return l === 1 ? t('pzLevel1') : l === 2 ? t('pzLevel2') : t('pzLevel3');
}

/**
 * 做题时棋盘看哪一块：把所有子和正解里会下到的点框起来，四周留一格半，取方形，
 * 至少 9 格宽（再小就看不出是棋盘上的一块了）。靠近边的那一侧直接放到棋盘边，
 * 让边框露出来。小棋盘（吃子题 9 路）整张都看。
 */
export function puzzleWindow(p: Puzzle): { x: number; y: number; w: number } | null {
  const n = p.size;
  if (n < 13) return null;
  const M = 1.05;
  const pts = [...p.b, ...p.w, ...p.line].filter((i) => i >= 0);
  if (!pts.length) return null;
  const xs = pts.map((i) => i % n);
  const ys = pts.map((i) => Math.floor(i / n));
  const PAD = 1.5;
  const MIN = 9;
  const axis = (lo: number, hi: number, w: number): number => {
    let a = (lo + hi) / 2 - w / 2;
    // 离边不到一格半：贴到边框外沿
    if (lo - PAD < 0.6) a = -M;
    else if (hi + PAD > n - 1.6) a = n - 1 + M - w;
    return Math.max(-M, Math.min(n - 1 + M - w, a));
  };
  const lox = Math.min(...xs);
  const hix = Math.max(...xs);
  const loy = Math.min(...ys);
  const hiy = Math.max(...ys);
  // 贴边的一侧要把留白也算进宽度
  const need = (lo: number, hi: number) => {
    const a = lo - PAD < 0.6 ? -M : lo - PAD;
    const b = hi + PAD > n - 1.6 ? n - 1 + M : hi + PAD;
    return b - a;
  };
  const w = Math.min(n - 1 + 2 * M, Math.max(MIN, need(lox, hix), need(loy, hiy)));
  if (w >= n - 1 + 2 * M - 0.5) return null;
  return { x: axis(lox, hix, w), y: axis(loy, hiy, w), w };
}

export class PuzzleScreen implements Screen {
  readonly el = h('main', { class: 'game puzzle' });
  private board: BoardView | null = null;
  private readonly boardWrap = h('div', { class: 'board-wrap' });
  private session: PuzzleSession | null = null;
  private all: Puzzle[] = [];
  private daily = false;
  private hintAt = -1;
  private wrongAt = -1;
  private status = '';
  private revealed = false;
  /** 这道题错了几次、用没用提示 */
  private misses = 0;
  private hinted = false;
  private busy = false;
  private timers: number[] = [];
  private taken: { idx: number; color: 1 | 2 }[] = [];
  private disposed = false;

  constructor(
    private readonly nav: Navigate,
    id: string,
  ) {
    this.el.append(h('div', { class: 'pz-loading' }));
    loadPuzzles().then((all) => {
      if (this.disposed) return;
      this.all = all;
      const p = id === 'today' ? dailyPuzzle(all) : all.find((x) => x.id === id);
      this.daily = id === 'today';
      if (!p) return this.renderMissing();
      this.start(p);
    });
  }

  rerender(): void {
    if (this.session) this.render();
  }

  dispose(): void {
    this.disposed = true;
    for (const x of this.timers) clearTimeout(x);
  }

  private later(ms: number, fn: () => void): void {
    this.timers.push(window.setTimeout(fn, ms));
  }

  private start(p: Puzzle): void {
    for (const x of this.timers) clearTimeout(x);
    this.timers = [];
    this.session = new PuzzleSession(p);
    this.hintAt = -1;
    this.wrongAt = -1;
    this.status = '';
    this.revealed = false;
    this.misses = 0;
    this.hinted = false;
    this.busy = false;
    this.taken = [];
    if (!this.board || this.board.el.dataset.size !== String(p.size)) {
      this.board = new BoardView(p.size, { onPlay: (i) => this.onPlay(i), confirm: () => false /* 做题、教程下错了可以重来，点一下就落子，不用确认 */ });
      this.boardWrap.replaceChildren(this.board.el);
    }
    this.board.focus(puzzleWindow(p));
    this.render();
  }

  private renderMissing(): void {
    this.el.replaceChildren(
      h('main', { class: 'page notfound' }, emptyState({ brush: t('errBrushLost'), text: t('pzMissing'), actions: [{ label: t('pzBackList'), primary: true, onClick: () => this.nav('/puzzles') }] })),
    );
  }

  private onPlay(idx: number): void {
    const s = this.session;
    if (!s || this.busy || s.done || this.revealed) return;
    const r = s.play(idx);
    if (r.kind === 'illegal') return;
    this.hintAt = -1;
    if (r.kind === 'wrong') {
      // 先让那颗子落下，再退回去
      this.wrongAt = idx;
      this.misses++;
      this.status = t(s.puzzle.kind === 'defend' ? 'pzWrongDefend' : s.puzzle.kind === 'escape' ? 'pzWrongEscape' : r.unblocked ? 'pzWrongBlock' : 'pzWrong');
      this.busy = true;
      this.render();
      const wrap = this.boardWrap;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        wrap.classList.remove('nope');
        void wrap.offsetWidth;
        wrap.classList.add('nope');
      }
      if (settings().vibrate) navigator.vibrate?.([12, 40, 12]);
      this.later(650, () => {
        this.wrongAt = -1;
        this.busy = false;
        this.render();
      });
      return;
    }
    this.taken = r.taken.filter((x) => x.color === 2);
    if (r.kind === 'solved') return this.solved();
    // 对了：白棋稍等一下再应
    this.status = t(r.open ? 'pzOpen' : r.slow ? 'pzRightSlow' : 'pzRight');
    this.busy = true;
    this.renderAt(s.moves.length - (r.reply >= 0 ? 1 : 0));
    if (this.taken.length) playCapture(this.taken.length);
    this.later(420, () => {
      this.busy = false;
      this.taken = r.taken.filter((x) => x.color === 1);
      // 走了更长的必胜路：这句留到下一手，让人看清"不是错了，是绕了一点"
      this.status = r.open ? t('pzOpenGo') : r.slow ? t('pzSlowGo') : '';
      this.render();
    });
  }

  private solved(): void {
    const s = this.session!;
    if (!this.revealed) markSolved(s.puzzle.id, this.daily);
    this.status = '';
    this.render();
    if (this.taken.length) playCapture(this.taken.length);
    this.later(380, () => playResult(this.revealed ? 'draw' : 'win'));
  }

  private showHint(): void {
    const s = this.session;
    if (!s || this.busy || s.done) return;
    this.hintAt = s.hint();
    this.hinted = true;
    this.status = this.hintAt >= 0 ? t('pzHintText') : t('pzNoHint');
    this.render();
  }

  /** 看答案：从现在的局面把剩下的正解一手一手摆出来；走到别的路上去了就摆回题面从头演示 */
  private reveal(): void {
    if (!this.session || this.busy || this.session.done) return;
    if (this.session.slow) this.session = new PuzzleSession(this.session.puzzle);
    const s = this.session;
    this.revealed = true;
    this.hintAt = -1;
    const step = () => {
      if (this.disposed || s.done) {
        this.solved();
        return;
      }
      const m = s.hint();
      if (m < 0) return this.render();
      const r = s.play(m);
      this.taken = r.taken;
      this.render();
      this.later(560, step);
    };
    this.status = t('pzRevealing');
    this.render();
    this.later(300, step);
  }

  /** 题库里的下一题：按阶梯顺序往下；做完每日一题，接到这个棋种阶梯上第一道没解过的 */
  private nextPuzzle(): Puzzle | null {
    const p = this.session!.puzzle;
    const pool = this.all.filter((x) => x.game === p.game);
    if (this.daily) {
      const done = solvedIds();
      return pool.find((x) => !done.has(x.id) && x.id !== p.id) ?? null;
    }
    return pool[p.order + 1] ?? null;
  }

  private renderAt(n: number): void {
    // 只画到第 n 手（白棋的应手还没出来）
    const s = this.session!;
    const st = s.stones();
    for (let k = n; k < s.moves.length; k++) if (s.moves[k] >= 0) st[s.moves[k]] = 0;
    this.drawBoard(st, s.moves[n - 1] ?? -1, false);
    this.renderPanel();
  }

  private drawBoard(stones: Uint8Array, last: number, live: boolean): void {
    const s = this.session!;
    const notes: BoardNote[] = [];
    if (this.hintAt >= 0) notes.push({ idx: this.hintAt, kind: 'ring', label: '' });
    if (this.wrongAt >= 0) {
      stones = stones.slice();
      stones[this.wrongAt] = 1;
    }
    this.board!.update({
      stones,
      last: this.wrongAt >= 0 ? this.wrongAt : last,
      fresh: this.wrongAt >= 0 ? this.wrongAt : last,
      turn: live && !s.done && !this.busy && !this.revealed ? 1 : null,
      notes,
      atari: s.puzzle.game === 'go' ? s.targetStones() : null,
      taken: this.taken,
      winLine: null,
    });
  }

  private render(): void {
    const s = this.session;
    if (!s) return;
    this.drawBoard(s.stones(), s.last, true);
    this.renderPanel();
  }

  private renderPanel(): void {
    const s = this.session!;
    const p = s.puzzle;
    const done = s.done;
    const used = Math.min(s.total, Math.ceil(s.moves.length / 2));
    const chapter = chapterOf(this.all, p.game, p.chapter);
    const solved = solvedIds();
    const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => this.nav('/puzzles') } }, icon('back'));
    const today = new Date();
    const kicker = this.daily
      ? t('pzDailyKicker', { m: today.getMonth() + 1, d: today.getDate() })
      : `${p.game === 'gomoku' ? t('gameGomoku') : t('pzGameGo')} · ${t('pzChapter', { n: p.chapter + 1 })} · ${t('pzInChapter', { a: p.order - chapter[0].order + 1, b: chapter.length })}`;
    const segs = Array.from({ length: s.total }, (_, i) => h('i', { class: i < used ? 'on' : i === used && !done ? 'cur' : '' }));

    let foot: HTMLElement;
    if (done) {
      const next = this.nextPuzzle();
      const lines: (HTMLElement | string)[] = [];
      if (this.daily && dailyDone(dayKey()) && !this.revealed) lines.push(h('p', { class: 'pz-streak', text: t('pzStreak', { n: streak() }) }));
      const chapterDone = !this.daily && !this.revealed && chapter.every((x) => solved.has(x.id));
      if (chapterDone) lines.push(h('p', { class: 'pz-streak', text: t('pzChapterDone', { n: p.chapter + 1 }) }));
      const nextLabel = !this.daily && next && next.chapter !== p.chapter ? t('pzChapter', { n: next.chapter + 1 }) + ' →' : t('pzNext');
      foot = h(
        'div',
        { class: 'pz-done' },
        h('div', { class: 'pz-done-head' }, h('span', { class: this.revealed ? 'stamp sm grey' : 'stamp sm', text: this.revealed ? '阅' : '解' }), h('b', { text: this.revealed ? t('pzRevealedTitle') : this.hinted ? t('pzSolvedHinted') : this.misses ? t('pzSolvedTries', { n: this.misses }) : t('pzSolvedClean') })),
        ...lines,
        h(
          'div',
          { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn line-btn', text: t('pzRetry'), on: { click: () => this.start(p) } }),
          next ? h('button', { type: 'button', class: 'btn seal-btn', text: nextLabel, on: { click: () => this.nav(`/puzzles/${next.id}`) } }) : null,
        ),
      );
    } else {
      foot = h(
        'div',
        { class: 'btn-row pz-actions' },
        h('button', { type: 'button', class: 'btn line-btn', disabled: this.busy || this.revealed, text: t('pzHint'), on: { click: () => this.showHint() } }),
        h('button', { type: 'button', class: 'btn text-btn', disabled: this.busy || this.revealed, text: t('pzAnswer'), on: { click: () => this.reveal() } }),
        s.slow ? h('button', { type: 'button', class: 'btn text-btn', disabled: this.busy || this.revealed, text: t('pzRestart'), on: { click: () => this.start(p) } }) : null,
      );
    }

    const head = h(
      'div',
      { class: 'pz-head' },
      h('div', null, h('p', { class: 'pz-kicker', text: kicker }), h('h1', { class: 'pz-title brush', text: puzzleTitle(p) })),
      h('div', { class: 'pz-goal' }, h('b', { text: movesText(p) }), h('span', { text: puzzleGoal(p) })),
    );
    const progress = h(
      'div',
      { class: 'pz-steps' },
      h('b', { text: done ? t('pzDoneSteps') : t('pzStepN', { n: used + 1 }) }),
      h('span', { class: 'pz-segs', 'aria-hidden': 'true' }, ...segs),
      h('span', { class: 'pz-status', role: 'status', text: this.status || (done ? '' : t('pzTapHint')) }),
    );
    const solvedBefore = !this.daily && isSolved(p.id) && !done ? h('p', { class: 'pz-note', text: t('pzSolvedBefore') }) : null;
    // 这一章的十道题：解过的实心，正在做的这道描红
    const dots = this.daily
      ? null
      : h(
          'div',
          { class: 'pz-chapter', 'aria-hidden': 'true' },
          ...chapter.map((x) =>
            h('a', {
              href: `/puzzles/${x.id}`,
              class: (solved.has(x.id) ? 'on' : '') + (x.id === p.id ? ' cur' : ''),
              tabindex: '-1',
              on: {
                click: (e: MouseEvent) => {
                  e.preventDefault();
                  if (x.id !== p.id && !this.busy) this.nav(`/puzzles/${x.id}`);
                },
              },
            }),
          ),
        );

    this.el.replaceChildren(
      h('header', { class: 'bar' }, back, h('div', { class: 'bar-mid' }, h('p', { class: 'title', text: this.daily ? t('pzDaily') : t('pzLibrary') })), h('span', { class: 'icon-btn ghost' })),
      h('div', { class: 'game-body' }, h('div', { class: 'board-col' }, head, this.boardWrap), h('div', { class: 'side-col' }, progress, foot, solvedBefore, dots)),
      tabBar('puzzles', this.nav),
    );
    document.title = `${this.daily ? t('pzDaily') : t('pzLibrary')} · ${t('siteName')}`;
  }
}
