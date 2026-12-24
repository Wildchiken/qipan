// "题目"标签页：每日一题、连续天数、题库（每个棋种一条从易到难的阶梯，十题一章），以及新手教程和规则说明的入口。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { miniBoard } from './board.ts';
import { tabBar } from './tabbar.ts';
import { t } from '../i18n.ts';
import { waterScene } from './scroll.ts';
import { dailyDone, lastWeek, missedIds, solvedIds, streak } from '../store/puzzles.ts';
import { chapterCount, chapterOf, dailyPuzzle, withPuzzles, type Puzzle, type PuzzleGame, type PuzzleKind, type PuzzleLevel } from '../puzzles/data.ts';
import { LESSONS } from '../puzzles/lessons.ts';
import { levelText, movesText, puzzleGoal, puzzleTitle } from './puzzle-screen.ts';
import type { Navigate, Screen } from '../modes/types.ts';

export class PuzzlesScreen implements Screen {
  readonly el = h('main', { class: 'page puzzles' });
  private all: Puzzle[] | null = null;
  private disposed = false;

  constructor(private readonly nav: Navigate) {
    this.render();
    // 没下载下来：先只显示学棋那部分，点进题目时会再试
    withPuzzles(
      (all) => {
        if (this.disposed) return;
        this.all = all;
        this.render();
      },
      () => undefined,
    );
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
        h('span', { class: 'pz-card-title', text: daily ? `${puzzleTitle(daily)} · ${movesText(daily)}` : '…' }),
        h('span', { class: 'pz-card-sub', text: daily ? `${daily.game === 'gomoku' ? t('gameGomoku') : t('pzGameGo')} · ${levelText(daily.level)} · ${puzzleGoal(daily)}` : '' }),
      ),
      done ? h('span', { class: 'stamp sm', text: t('sealSolved') }) : icon('arrow'),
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

    const known = new Set((all ?? []).map((p) => p.id));
    const missed = missedIds().filter((id) => known.has(id)).length;
    const mistakes = missed
      ? h(
          'section',
          { class: 'pz-group' },
          this.link('/puzzles/missed', 'pz-lv pz-resume', h('span', { class: 'pz-lv-name', text: t('pzMissed') }), h('span', { class: 'pz-lv-sub', text: t('pzMissedSub') }), h('span', { class: 'pz-lv-count', text: t('pzMissedCount', { n: missed }) }), icon('arrow')),
        )
      : null;

    const solved = solvedIds();
    const kindName: Record<PuzzleKind, string> = { vcf: t('pzKindVcf'), defend: t('pzKindDefend'), capture: t('pzKindCapture'), escape: t('pzKindEscape') };
    const group = (game: PuzzleGame, title: string, sub: string) => {
      const pool = (all ?? []).filter((p) => p.game === game);
      const got = pool.filter((p) => solved.has(p.id)).length;
      const next = pool.find((p) => !solved.has(p.id));
      // 接着做：阶梯上第一道还没解的
      const resume = this.link(
        next ? `/puzzles/${next.id}` : pool.length ? `/puzzles/${pool[0].id}` : '/puzzles',
        'pz-lv pz-resume',
        h('span', { class: 'pz-lv-name', text: next || !pool.length ? t('pzContinue') : t('pzAllDone') }),
        h('span', { class: 'pz-lv-sub', text: next ? t('pzContinueAt', { c: next.chapter + 1, n: next.order + 1 }) : '' }),
        h('span', { class: 'pz-lv-count', text: all ? t('pzSolvedCount', { a: got, b: pool.length }) : '' }),
        icon('arrow'),
      );
      // 每章一格：格子里的进度条是这章解了几道；按难度档分三排
      const n = all ? chapterCount(all, game) : 0;
      const seenKinds = new Set<PuzzleKind>();
      const tiles = Array.from({ length: n }, (_, c) => {
        const ch = chapterOf(all!, game, c);
        const k = ch.filter((p) => solved.has(p.id)).length;
        const fresh = [...new Set(ch.map((p) => p.kind))].filter((x) => !seenKinds.has(x));
        for (const x of fresh) seenKinds.add(x);
        const first = ch.find((p) => !solved.has(p.id)) ?? ch[0];
        const cur = !!next && next.chapter === c;
        const tile = this.link(
          `/puzzles/${first.id}`,
          'pz-ch' + (k === ch.length ? ' done' : '') + (cur ? ' cur' : ''),
          h('b', { text: String(c + 1) }),
          h('i', { style: `--k:${k / ch.length}` }),
        );
        tile.title = t('pzChapter', { n: c + 1 }) + ' · ' + t('pzSolvedCount', { a: k, b: ch.length }) + (c > 0 && fresh.length ? ' · ' + t('pzChapterNew', { k: fresh.map((x) => kindName[x]).join('、') }) : '');
        if (c > 0 && fresh.length) tile.append(h('em', { text: kindName[fresh[0]] }));
        return { tile, level: ch[0].level as PuzzleLevel };
      });
      const tiers = ([1, 2, 3] as PuzzleLevel[]).map((lv) => {
        const mine = tiles.map((x, c) => ({ ...x, c })).filter((x) => x.level === lv);
        if (!mine.length) return null;
        return h(
          'div',
          { class: 'pz-tier' },
          h('p', null, h('b', { text: levelText(lv) }), h('span', { text: t('pzTierRange', { a: mine[0].c + 1, b: mine[mine.length - 1].c + 1 }) })),
          h('div', { class: 'pz-chs' }, ...mine.map((x) => x.tile)),
        );
      });
      return h('section', { class: 'pz-group' }, h('h2', null, title, h('small', { text: sub })), resume, ...tiers);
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
      waterScene(n),
      dailyCard,
      streakRow,
      ...(mistakes ? [mistakes] : []),
      // 一道题都没解过的多半是新手：学棋放前面，不埋在几十章题目下面
      ...(solved.size ? [] : [learn]),
      group('gomoku', t('pzLibGomoku'), t('pzLibGomokuSub')),
      group('go', t('pzLibGo'), t('pzLibGoSub')),
      ...(solved.size ? [learn] : []),
      tabBar('puzzles', this.nav),
    );
    document.title = `${t('tabPuzzles')} · ${t('siteName')}`;
  }
}
