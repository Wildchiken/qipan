// 新手教程页（/learn/gomoku/1）和规则说明页（/rules/gomoku）。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { BoardView, miniBoard, type BoardNote } from './board.ts';
import { goHome } from './controls.ts';
import { goWhy, nope } from './nope.ts';
import { tabBar } from './tabbar.ts';
import { playCapture, playSolved } from './sound.ts';
import { getLang, t } from '../i18n.ts';
import { LESSONS, at, type Lesson, type Text } from '../puzzles/lessons.ts';
import { RULES } from '../puzzles/rules-text.ts';
import { PuzzleSession } from '../puzzles/session.ts';
import type { PuzzleGame } from '../puzzles/data.ts';
import { KOMI, countArea, type AreaCount } from '../go/rules.ts';
import { goBack, type Navigate, type Screen } from '../modes/types.ts';

const tx = (x: Text) => (getLang() === 'zh' ? x.zh : x.en);

function lessonPuzzle(l: Lesson, game: PuzzleGame) {
  const size = l.size;
  const target = l.target ? at(l.target, size) : undefined;
  return {
    id: 'lesson',
    game,
    size,
    b: l.b.map((x) => at(x, size)),
    w: l.w.map((x) => at(x, size)),
    kind: game === 'gomoku' ? ('vcf' as const) : ('capture' as const),
    steps: l.steps ?? 1,
    moves: l.steps ?? 1,
    order: 0,
    chapter: 0,
    line: [],
    target,
    count: 1,
    level: 1 as const,
  };
}

function lessonStones(l: Lesson): Uint8Array {
  const st = new Uint8Array(l.size * l.size);
  for (const x of l.b) st[at(x, l.size)] = 1;
  for (const x of l.w) st[at(x, l.size)] = 2;
  return st;
}

export class LessonScreen implements Screen {
  readonly back = '/puzzles';
  readonly el = h('main', { class: 'page learn' });
  private readonly lessons: Lesson[];
  private readonly lesson: Lesson;
  private readonly board: BoardView;
  private readonly boardWrap = h('div', { class: 'board-wrap' });
  private session: PuzzleSession | null = null;
  private stones: Uint8Array;
  private last = -1;
  private ok = false;
  private msg = '';
  private wrongAt = -1;
  private taken: { idx: number; color: 1 | 2 }[] = [];
  /** 数地盘的课：已经停了一手，电脑数好了 */
  private counted = false;
  private timers: number[] = [];

  constructor(
    private readonly nav: Navigate,
    private readonly game: PuzzleGame,
    n: number,
  ) {
    this.lessons = LESSONS[game];
    this.lesson = this.lessons[Math.min(Math.max(n, 1), this.lessons.length) - 1];
    this.board = new BoardView(this.lesson.size, { onPlay: (i) => this.onPlay(i), onReject: (i) => nope(this.boardWrap, goWhy(this.session!.goState!, i)), confirm: () => false /* 做题、教程下错了可以重来，点一下就落子，不用确认 */ });
    this.boardWrap.append(this.board.el);
    this.stones = lessonStones(this.lesson);
    this.reset();
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    for (const x of this.timers) clearTimeout(x);
  }

  private reset(): void {
    this.session = this.lesson.mode === 'puzzle' ? new PuzzleSession(lessonPuzzle(this.lesson, this.game)) : null;
    this.stones = lessonStones(this.lesson);
    this.last = -1;
    this.ok = false;
    this.msg = '';
    this.taken = [];
    this.counted = false;
    this.render();
  }

  private wrong(idx: number): void {
    this.wrongAt = idx;
    this.msg = t('learnWrong');
    this.render();
    this.boardWrap.classList.remove('nope');
    void this.boardWrap.offsetWidth;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.boardWrap.classList.add('nope');
    this.timers.push(
      window.setTimeout(() => {
        if (this.wrongAt !== idx) return;
        this.wrongAt = -1;
        this.render();
      }, 650),
    );
  }

  private onPlay(idx: number): void {
    if (this.ok) return;
    // 下错的那颗子还没收：直接收掉，不让人等
    this.wrongAt = -1;
    const l = this.lesson;
    if (l.mode === 'count') {
      this.msg = t('learnNoGain');
      this.render();
      return;
    }
    if (l.mode === 'point') {
      if (this.stones[idx]) return;
      if (!(l.accept ?? []).some((x) => at(x, l.size) === idx)) return this.wrong(idx);
      this.stones[idx] = 1;
      this.last = idx;
      this.ok = true;
      this.msg = '';
      this.render();
      this.timers.push(window.setTimeout(() => playSolved(), 300));
      return;
    }
    const s = this.session!;
    const r = s.play(idx);
    if (r.kind === 'illegal') return;
    if (r.kind === 'wrong') return this.wrong(idx);
    this.stones = s.stones();
    this.last = s.last;
    this.taken = r.taken;
    if (r.taken.length) playCapture(r.taken.length);
    if (r.kind === 'solved') {
      this.ok = true;
      this.msg = '';
      this.timers.push(window.setTimeout(() => playSolved(), 300));
    } else this.msg = t('learnGood');
    this.render();
  }

  private area(): AreaCount {
    const l = this.lesson;
    return countArea(this.stones, l.size, (l.dead ?? []).map((x) => at(x, l.size)), KOMI);
  }

  private pass(): void {
    this.counted = true;
    this.msg = '';
    this.render();
  }

  /** 看着数好的地盘说谁赢 */
  private judge(black: boolean): void {
    if (black !== this.area().margin > 0) {
      this.msg = t('learnRecount');
      this.render();
      return;
    }
    this.ok = true;
    this.msg = '';
    this.render();
    playSolved();
  }

  /** 数地盘的课：说明下面的按钮 */
  private countButtons(): HTMLElement {
    const btn = (action: string, text: string, go: () => void, cls = 'line-btn') => h('button', { type: 'button', class: `btn ${cls}`, 'data-action': action, text, on: { click: go } });
    return h(
      'div',
      { class: 'btn-row' },
      ...(this.counted ? [btn('black-wins', t('blackWins'), () => this.judge(true)), btn('white-wins', t('whiteWins'), () => this.judge(false))] : [btn('pass', t('goPass'), () => this.pass(), 'seal-btn')]),
    );
  }

  private render(): void {
    const l = this.lesson;
    const counting = l.mode === 'count';
    const area = (l.territory && this.ok) || this.counted ? this.area() : null;
    const count = this.lessons.length;
    const k = this.lessons.indexOf(l);
    const rings = this.ok ? l.after : this.session?.moves.length ? [] : l.ring;
    const notes: BoardNote[] = (rings ?? []).map((x) => ({ idx: at(x, l.size), kind: 'ring', label: '' }));
    const stones = this.stones.slice();
    if (this.wrongAt >= 0) stones[this.wrongAt] = 1;
    this.board.update({
      stones,
      last: this.wrongAt >= 0 ? this.wrongAt : this.last,
      fresh: this.wrongAt >= 0 ? this.wrongAt : this.last,
      turn: this.ok || this.counted ? null : 1,
      notes,
      illegal: this.session?.illegal() ?? null,
      territory: area?.owner ?? null,
      dead: this.counted ? (l.dead ?? []).map((x) => at(x, l.size)) : null,
      atari: this.session && this.game === 'go' ? this.session.targetStones() : null,
      taken: this.taken,
    });
    const close = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('learnExit'), on: { click: () => this.nav('/puzzles') } }, icon('close'));
    const bar = h(
      'div',
      { class: 'learn-progress', role: 'img', 'aria-label': t('learnOf', { n: k + 1, m: count }) },
      ...this.lessons.map((_, i) => h('i', { class: i < k ? 'past' : i === k ? (this.ok ? 'past' : 'cur') : '' })),
    );
    const prev = k > 0 ? h('button', { type: 'button', class: 'btn line-btn', text: t('learnPrev'), on: { click: () => this.nav(`/learn/${this.game}/${k}`) } }) : null;
    const nextLabel = k + 1 < count ? t('learnNext') : t('learnToPlay');
    const next = h('button', {
      type: 'button',
      class: this.ok ? 'btn seal-btn' : 'btn line-btn',
      text: nextLabel,
      // 学完了：回这种棋的首页，默认就是最容易的电脑
      on: { click: () => (k + 1 < count ? this.nav(`/learn/${this.game}/${k + 2}`) : goHome(this.game, this.nav)) },
    });
    const card = this.ok
      ? h('section', { class: 'learn-task done' }, h('p', { class: 'learn-task-title', text: t('learnDone') }), h('p', { text: tx(l.done) }))
      : h(
          'section',
          { class: 'learn-task' },
          h('p', { class: 'learn-task-title', text: t('learnTry') }),
          h('p', { text: this.counted && area ? t('learnCounted', { b: area.black, w: area.white, k: KOMI, s: area.white + KOMI }) : tx(l.task) }),
          this.msg ? h('p', { class: 'learn-msg', role: 'status', text: this.msg }) : null,
          counting ? this.countButtons() : null,
        );
    this.el.replaceChildren(
      h('header', { class: 'learn-head' }, close, bar, h('span', { class: 'learn-count', text: `${k + 1} / ${count}` })),
      h(
        'div',
        { class: 'learn-body' },
        h('section', { class: 'learn-text' }, h('p', { class: 'learn-kicker', text: tx(l.kicker) }), h('h1', { text: tx(l.title) }), h('p', { text: tx(l.body) })),
        this.boardWrap,
        h('div', { class: 'learn-side' }, card, h('div', { class: 'btn-row learn-nav' }, prev, this.ok ? null : h('button', { type: 'button', class: 'btn text-btn', on: { click: () => this.reset() } }, icon('again'), t('learnReset')), next)),
      ),
      tabBar('puzzles', this.nav),
    );
    document.title = `${tx(l.title)} · ${t('siteName')}`;
  }
}

export class RulesScreen implements Screen {
  /** 从哪页点进来就回哪页，由 main.ts 填 */
  back?: string;
  readonly el = h('main', { class: 'page rules' });

  constructor(
    private readonly nav: Navigate,
    private readonly game: PuzzleGame,
    /** 从完整围棋点进来的：先讲完整围棋怎么算赢 */
    private readonly full = false,
  ) {
    this.render();
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    // 无
  }

  private render(): void {
    const r = RULES[this.game];
    const sections = this.full ? r.sections.filter((x) => x.kind !== 'capture') : r.sections;
    const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => goBack(this.nav, '/puzzles') } }, icon('back'));
    const fig = (i: number) => {
      const l = LESSONS[this.game][i];
      if (!l) return null;
      return h('figure', { class: 'rules-fig' }, miniBoard([], l.size, lessonStones(l)), h('figcaption', { text: tx(l.title) }));
    };
    const other: PuzzleGame = this.game === 'gomoku' ? 'go' : 'gomoku';
    this.el.replaceChildren(
      h('header', { class: 'bar' }, back, h('div', { class: 'bar-mid' }, h('p', { class: 'title', text: tx(r.title) })), h('span', { class: 'icon-btn ghost' })),
      h(
        'article',
        { class: 'rules-body' },
        h('h1', { text: tx(r.title) }),
        h('p', { class: 'rules-intro', text: tx(r.intro) }),
        ...sections.map((sec) =>
          h('section', null, h('h2', { text: tx(sec.title) }), ...sec.body.map((b) => h('p', { text: tx(b) })), sec.figure !== undefined ? fig(sec.figure) : null),
        ),
        h(
          'div',
          { class: 'btn-row rules-actions' },
          h('button', { type: 'button', class: 'btn seal-btn', text: t('rulesToLessons'), on: { click: () => this.nav(`/learn/${this.game}/1`) } }),
          h('button', { type: 'button', class: 'btn line-btn', text: other === 'go' ? t('rulesGo') : t('rulesGomoku'), on: { click: () => this.nav(`/rules/${other}`) } }),
        ),
      ),
      tabBar('puzzles', this.nav),
    );
    document.title = `${tx(r.title)} · ${t('siteName')}`;
  }
}
