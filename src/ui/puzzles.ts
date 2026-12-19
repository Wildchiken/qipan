// "题目"标签页：每日一题、连续天数、题库（按棋种和难度），以及新手教程和规则说明的入口。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { miniBoard } from './board.ts';
import { tabBar } from './tabbar.ts';
import { t } from '../i18n.ts';
import { dailyDone, lastWeek, solvedIds, streak } from '../store/puzzles.ts';
import { dailyPuzzle, loadPuzzles, type Puzzle, type PuzzleGame, type PuzzleLevel } from '../puzzles/data.ts';
import { LESSONS } from '../puzzles/lessons.ts';
import { levelText, puzzleGoal, stepsText } from './puzzle-screen.ts';
import type { Navigate, Screen } from '../modes/types.ts';

export class PuzzlesScreen implements Screen {
  readonly el = h('main', { class: 'page puzzles' });
  private all: Puzzle[] | null = null;
  private disposed = false;

  constructor(private readonly nav: Navigate) {
    this.render();
    loadPuzzles().then((all) => {
      if (this.disposed) return;
      this.all = all;
      this.render();
    });
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    this.disposed = true;
  }

  private link(path: string, cls: string, ...kids: (Node | string | null)[]): HTMLAnchorElement {
    return h(
      'a',
      {
        href: path,
        class: cls,
        on: {
          click: (e: MouseEvent) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            this.nav(path);
          },
        },
      },
      ...kids,
    );
  }

  private art(p: Puzzle): SVGSVGElement {
    const st = new Uint8Array(p.size * p.size);
    for (const i of p.b) st[i] = 1;
    for (const i of p.w) st[i] = 2;
    return miniBoard([], p.size, st);
  }

  private render(): void {
    const all = this.all;
    const today = new Date();
    const daily = all ? dailyPuzzle(all) : null;
    const done = dailyDone();

    const dailyCard = this.link(
      '/puzzles/today',
      'pz-card',
      h('span', { class: 'pz-art' }, daily ? this.art(daily) : null),
      h(
        'span',
        { class: 'pz-card-text' },
        h('span', { class: 'pz-kicker', text: t('pzDailyKicker', { m: today.getMonth() + 1, d: today.getDate() }) }),
        h('span', { class: 'pz-card-title', text: daily ? `${daily.game === 'gomoku' ? t('pzTitleGomoku') : t('pzTitleGo')} · ${stepsText(daily.steps)}` : '…' }),
        h('span', { class: 'pz-card-sub', text: daily ? `${daily.game === 'gomoku' ? t('gameGomoku') : t('pzGameGo')} · ${levelText(daily.level)} · ${puzzleGoal(daily)}` : '' }),
      ),
      done ? h('span', { class: 'stamp sm', text: '解' }) : icon('arrow'),
    );

    const week = lastWeek();
    const n = streak();
    const streakRow = h(
      'div',
      { class: 'pz-week' },
      h('b', { text: n ? t('pzStreak', { n }) : t('pzStreakNone') }),
      h(
        'span',
        { class: 'pz-days', 'aria-hidden': 'true' },
        ...week.map((d, i) => h('i', { class: d.done ? 'on' : i === 6 ? 'today' : '', title: d.key })),
      ),
    );

    const solved = solvedIds();
    const group = (game: PuzzleGame, title: string, sub: string) => {
      const rows = ([1, 2, 3] as PuzzleLevel[]).map((lv) => {
        const pool = (all ?? []).filter((p) => p.game === game && p.level === lv);
        if (all && !pool.length) return null;
        const got = pool.filter((p) => solved.has(p.id)).length;
        const next = pool.find((p) => !solved.has(p.id)) ?? pool[0];
        const steps = pool.length ? [...new Set(pool.map((p) => p.steps))].sort((a, b) => a - b) : [];
        const range = steps.length ? (steps.length > 1 ? t('pzStepsRange', { a: steps[0], b: steps[steps.length - 1] }) : t('pzStepsOne', { n: steps[0] })) : '';
        return this.link(
          next ? `/puzzles/${next.id}` : '/puzzles',
          'pz-lv',
          h('span', { class: 'pz-lv-name', text: levelText(lv) }),
          h('span', { class: 'pz-lv-sub', text: range }),
          h('span', { class: 'pz-lv-count', text: all ? t('pzSolvedCount', { a: got, b: pool.length }) : '' }),
          icon('arrow'),
        );
      });
      return h('section', { class: 'pz-group' }, h('h2', null, title, h('small', { text: sub })), ...rows);
    };

    const learn = h(
      'section',
      { class: 'pz-group' },
      h('h2', null, t('pzLearn'), h('small', { text: t('pzLearnSub') })),
      this.link('/learn/gomoku/1', 'pz-lv', h('span', { class: 'pz-lv-name', text: t('gameGomoku') }), h('span', { class: 'pz-lv-sub', text: t('pzLessons', { n: LESSONS.gomoku.length }) }), h('span', { class: 'pz-lv-count' }), icon('arrow')),
      this.link('/learn/go/1', 'pz-lv', h('span', { class: 'pz-lv-name', text: t('pzGameGo') }), h('span', { class: 'pz-lv-sub', text: t('pzLessons', { n: LESSONS.go.length }) }), h('span', { class: 'pz-lv-count' }), icon('arrow')),
      this.link('/rules/gomoku', 'pz-lv', h('span', { class: 'pz-lv-name', text: t('rulesGomoku') }), h('span', { class: 'pz-lv-sub', text: t('rulesGomokuSub') }), h('span', { class: 'pz-lv-count' }), icon('arrow')),
      this.link('/rules/go', 'pz-lv', h('span', { class: 'pz-lv-name', text: t('rulesGo') }), h('span', { class: 'pz-lv-sub', text: t('rulesGoSub') }), h('span', { class: 'pz-lv-count' }), icon('arrow')),
    );

    this.el.replaceChildren(
      h('header', { class: 'page-head' }, h('h1', { text: t('tabPuzzles') }), h('p', { class: 'muted', text: t('pzSub') })),
      dailyCard,
      streakRow,
      group('gomoku', t('pzLibGomoku'), t('pzLibGomokuSub')),
      group('go', t('pzLibGo'), t('pzLibGoSub')),
      learn,
      tabBar('puzzles', this.nav),
    );
    document.title = `${t('tabPuzzles')} · ${t('siteName')}`;
  }
}
