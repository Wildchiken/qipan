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
import { dailyPuzzle, dayKey, loadPuzzles, type Puzzle } from '../puzzles/data.ts';
import { PuzzleSession } from '../puzzles/session.ts';
import type { Navigate, Screen } from '../modes/types.ts';

const STEP_WORDS = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九'];

export function stepsText(n: number): string {
  return t('pzWithin', { n: getLang() === 'zh' ? (STEP_WORDS[n] ?? String(n)) : n });
}

export function puzzleGoal(p: Puzzle): string {
  return p.game === 'gomoku' ? t('pzGoalGomoku') : t('pzGoalGo', { n: p.count ?? 1 });
}

export function levelText(l: number): string {
  return l === 1 ? t('pzLevel1') : l === 2 ? t('pzLevel2') : t('pzLevel3');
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
    this.busy = false;
    this.taken = [];
    if (!this.board || this.board.el.dataset.size !== String(p.size)) {
      this.board = new BoardView(p.size, { onPlay: (i) => this.onPlay(i), confirm: () => settings().confirm });
      this.boardWrap.replaceChildren(this.board.el);
    }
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
      this.status = t('pzWrong');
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
    this.status = t('pzRight');
    this.busy = true;
    this.renderAt(s.moves.length - (r.reply >= 0 ? 1 : 0));
    if (this.taken.length) playCapture(this.taken.length);
    this.later(420, () => {
      this.busy = false;
      this.taken = r.taken.filter((x) => x.color === 1);
      this.status = '';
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
    this.status = this.hintAt >= 0 ? t('pzHintText') : '';
    this.render();
  }

  /** 看答案：从现在的局面把剩下的正解一手一手摆出来 */
  private reveal(): void {
    const s = this.session;
    if (!s || this.busy || s.done) return;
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

  /** 题库里同一类、同一难度的下一道没解过的题 */
  private nextPuzzle(): Puzzle | null {
    const p = this.session!.puzzle;
    const done = solvedIds();
    const pool = this.all.filter((x) => x.game === p.game && x.level === p.level);
    const i = pool.findIndex((x) => x.id === p.id);
    for (let k = 1; k <= pool.length; k++) {
      const q = pool[(i + k) % pool.length];
      if (!done.has(q.id)) return q;
    }
    return pool[(i + 1) % pool.length] ?? null;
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
    const used = Math.min(p.steps, Math.ceil(s.moves.length / 2));
    const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => this.nav('/puzzles') } }, icon('back'));
    const today = new Date();
    const kicker = this.daily
      ? t('pzDailyKicker', { m: today.getMonth() + 1, d: today.getDate() })
      : `${p.game === 'gomoku' ? t('gameGomoku') : t('pzGameGo')} · ${levelText(p.level)} · ${t('pzNo', { n: Number(p.id.slice(1)) })}`;
    const segs = Array.from({ length: p.steps }, (_, i) => h('i', { class: i < used ? 'on' : i === used && !done ? 'cur' : '' }));

    let foot: HTMLElement;
    if (done) {
      const next = this.nextPuzzle();
      const lines: (HTMLElement | string)[] = [];
      if (this.daily && dailyDone(dayKey()) && !this.revealed) lines.push(h('p', { class: 'pz-streak', text: t('pzStreak', { n: streak() }) }));
      foot = h(
        'div',
        { class: 'pz-done' },
        h('div', { class: 'pz-done-head' }, h('span', { class: this.revealed ? 'stamp sm grey' : 'stamp sm', text: this.revealed ? '阅' : '解' }), h('b', { text: this.revealed ? t('pzRevealedTitle') : t('pzSolvedTitle') })),
        ...lines,
        h(
          'div',
          { class: 'btn-row' },
          h('button', { type: 'button', class: 'btn line-btn', text: t('pzRetry'), on: { click: () => this.start(p) } }),
          next ? h('button', { type: 'button', class: 'btn seal-btn', text: t('pzNext'), on: { click: () => this.nav(`/puzzles/${next.id}`) } }) : null,
        ),
      );
    } else {
      foot = h(
        'div',
        { class: 'btn-row pz-actions' },
        h('button', { type: 'button', class: 'btn line-btn', disabled: this.busy || this.revealed, text: t('pzHint'), on: { click: () => this.showHint() } }),
        h('button', { type: 'button', class: 'btn text-btn', disabled: this.busy || this.revealed, text: t('pzAnswer'), on: { click: () => this.reveal() } }),
      );
    }

    const head = h(
      'div',
      { class: 'pz-head' },
      h('div', null, h('p', { class: 'pz-kicker', text: kicker }), h('h1', { class: 'pz-title brush', text: p.game === 'gomoku' ? t('pzTitleGomoku') : t('pzTitleGo') })),
      h('div', { class: 'pz-goal' }, h('b', { text: stepsText(p.steps) }), h('span', { text: puzzleGoal(p) })),
    );
    const progress = h(
      'div',
      { class: 'pz-steps' },
      h('b', { text: done ? t('pzDoneSteps') : t('pzStepN', { n: used + 1 }) }),
      h('span', { class: 'pz-segs', 'aria-hidden': 'true' }, ...segs),
      h('span', { class: 'pz-status', role: 'status', text: this.status || (done ? '' : t('pzTapHint')) }),
    );
    const solvedBefore = !this.daily && isSolved(p.id) && !done ? h('p', { class: 'pz-note', text: t('pzSolvedBefore') }) : null;

    this.el.replaceChildren(
      h('header', { class: 'bar' }, back, h('div', { class: 'bar-mid' }, h('p', { class: 'title', text: this.daily ? t('pzDaily') : t('pzLibrary') })), h('span', { class: 'icon-btn ghost' })),
      h('div', { class: 'game-body' }, h('div', { class: 'board-col' }, head, this.boardWrap), h('div', { class: 'side-col' }, progress, foot, solvedBefore)),
      tabBar('puzzles', this.nav),
    );
    document.title = `${this.daily ? t('pzDaily') : t('pzLibrary')} · ${t('siteName')}`;
  }
}
