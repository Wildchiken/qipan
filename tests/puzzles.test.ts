import { describe, expect, it, beforeEach } from 'vitest';
import gomokuRaw from '../src/puzzles/gomoku.json';
import goRaw from '../src/puzzles/go.json';
import { addDays, dailyPuzzle, levelOf, type Puzzle } from '../src/puzzles/data.ts';
import { PuzzleSession } from '../src/puzzles/session.ts';
import { LESSONS, at } from '../src/puzzles/lessons.ts';
import { Engine } from '../src/ai/engine.ts';
import { newGo } from '../src/go/rules.ts';
import { captureFirstMoves, captureSteps } from '../src/go/capture-search.ts';
import { lastWeek, markSolved, streak } from '../src/store/puzzles.ts';

const all: Puzzle[] = [
  ...gomokuRaw.map((p): Puzzle => ({ ...p, game: 'gomoku', size: 15, level: levelOf('gomoku', p.steps) })),
  ...(goRaw as Omit<Puzzle, 'game' | 'level'>[]).map((p): Puzzle => ({ ...p, game: 'go', level: levelOf('go', p.steps) })),
];

/** 按提示一路下，看能不能在规定手数里解开 */
function solveByHints(p: Puzzle): boolean {
  const s = new PuzzleSession(p);
  for (let k = 0; k < p.steps; k++) {
    const r = s.play(s.hint());
    if (r.kind === 'solved') return true;
    if (r.kind !== 'right') return false;
  }
  return false;
}

describe('题库', () => {
  it('五子棋和吃子题都有，题号不重复', () => {
    expect(all.filter((p) => p.game === 'gomoku').length).toBeGreaterThan(100);
    expect(all.filter((p) => p.game === 'go').length).toBeGreaterThan(100);
    expect(new Set(all.map((p) => p.id)).size).toBe(all.length);
  });

  it('每道题的第一手就是题解的第一手，而且只有这一手', () => {
    for (const p of all) {
      if (p.game === 'gomoku') {
        const e = new Engine(15);
        e.setStones(p.b, p.w);
        expect(e.vcfSteps(1, 9), p.id).toBe(p.steps);
        expect(e.vcfFirstMoves(1, p.steps), p.id).toEqual([p.line[0]]);
      } else {
        const s = newGo(p.size);
        for (const i of p.b) s.board[i] = 1;
        for (const i of p.w) s.board[i] = 2;
        s.toMove = 1;
        expect(captureSteps(s, p.target!, 6), p.id).toBe(p.steps);
        expect(captureFirstMoves(s, p.target!, p.steps), p.id).toEqual([p.line[0]]);
      }
    }
  }, 60_000);

  it('每道题跟着提示走都能在规定手数里解开', () => {
    for (const p of all) expect(solveByHints(p), p.id).toBe(true);
  }, 60_000);

  it('走错一手不会被当成对的，局面也不变', () => {
    const p = all.find((x) => x.game === 'gomoku')!;
    const s = new PuzzleSession(p);
    const bad = Array.from({ length: 225 }, (_, i) => i).find((i) => s.canPlay(i) && i !== p.line[0] && !new Engine(15).vcfWithin(1, 1));
    const r = s.play(bad!);
    expect(r.kind).toBe('wrong');
    expect(s.moves).toEqual([]);
  });
});

describe('每日一题', () => {
  it('同一天同一道题，连着两天换棋种', () => {
    const a = dailyPuzzle(all, '2026-12-19');
    const b = dailyPuzzle(all, '2026-12-20');
    expect(dailyPuzzle(all, '2026-12-19')).toBe(a);
    expect(a!.game).not.toBe(b!.game);
  });

  it('周一入门、周末高手', () => {
    expect(dailyPuzzle(all, '2026-12-21')!.level).toBe(1); // 周一
    expect(dailyPuzzle(all, '2026-12-19')!.level).toBe(3); // 周六
  });

  it('一个月里同一棋种不重复', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 30; i++) seen.add(dailyPuzzle(all, addDays('2026-12-01', i))!.id);
    expect(seen.size).toBe(30);
  });
});

describe('连续天数', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      clear: () => m.clear(),
      key: () => null,
      length: 0,
    } as Storage;
  });

  it('今天还没做不算断', () => {
    const today = addDays(new Date().toISOString().slice(0, 10), 0);
    expect(streak()).toBe(0);
    markSolved('g1', true);
    expect(streak()).toBe(1);
    expect(streak(addDays(today, 1))).toBe(1);
    expect(streak(addDays(today, 2))).toBe(0);
    expect(lastWeek().at(-1)!.done).toBe(true);
  });

  it('不是每日一题不算天数', () => {
    markSolved('g2', false);
    expect(streak()).toBe(0);
  });
});

describe('教程', () => {
  it('两种棋各五课', () => {
    expect(LESSONS.gomoku).toHaveLength(5);
    expect(LESSONS.go).toHaveLength(5);
  });

  it('点一个点的课：答案点是空的', () => {
    for (const l of [...LESSONS.gomoku, ...LESSONS.go].filter((x) => x.mode === 'point')) {
      const taken = new Set([...l.b, ...l.w]);
      for (const a of l.accept!) expect(taken.has(a), a).toBe(false);
    }
  });

  it('做题的课：在规定手数里能解开', () => {
    for (const game of ['gomoku', 'go'] as const) {
      for (const l of LESSONS[game].filter((x) => x.mode === 'puzzle')) {
        const p: Puzzle = {
          id: 'l',
          game,
          size: l.size,
          b: l.b.map((x) => at(x, l.size)),
          w: l.w.map((x) => at(x, l.size)),
          steps: l.steps!,
          line: [],
          target: l.target ? at(l.target, l.size) : undefined,
          level: 1,
        };
        expect(solveByHints(p), l.title.zh).toBe(true);
        if (l.ring) expect(new PuzzleSession(p).hint(), l.title.zh).toBe(at(l.ring[0], l.size));
      }
    }
  });
});
