import { describe, expect, it, beforeEach } from 'vitest';
import { addDays, dayKey, dailyPuzzle, loadPuzzles, type Puzzle } from '../src/puzzles/data.ts';
import { DEFEND_DEPTH, ESCAPE_DEPTH, PuzzleSession } from '../src/puzzles/session.ts';
import { KOMI, countArea, groupAt, isLegal, newGo, playGo } from '../src/go/rules.ts';
import { LESSONS, at } from '../src/puzzles/lessons.ts';
import { Engine } from '../src/ai/engine.ts';
import { captureFirstMoves, captureSteps } from '../src/go/capture-search.ts';
import altTable from '../src/puzzles/gomoku-alt.json';
import { lastWeek, markSolved, streak } from '../src/store/puzzles.ts';

const all: Puzzle[] = await loadPuzzles();

/** 按提示一路下，看能不能在规定手数里解开 */
function solveByHints(p: Puzzle): boolean {
  const s = new PuzzleSession(p);
  for (let k = 0; k < p.moves; k++) {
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
      if (p.kind === 'defend') {
        // 不挡的话白棋 steps 手连续冲四赢；挡在答案上就冲不出来了
        const e = new Engine(15);
        e.setStones(p.b, p.w);
        expect(e.vcfSteps(2, 9), p.id).toBe(p.steps);
        e.play(p.line[0], 1);
        expect(e.vcfWithin(2, DEFEND_DEPTH), p.id).toBe(false);
      } else if (p.kind === 'escape') {
        const s = newGo(p.size);
        for (const i of p.b) s.board[i] = 1;
        for (const i of p.w) s.board[i] = 2;
        s.toMove = 2;
        expect(captureSteps(s, p.target!, 6), p.id).toBe(p.steps);
        s.toMove = 1;
        const one = new PuzzleSession(p);
        expect(one.play(p.line[0]).kind, p.id).toBe('solved');
        expect(ESCAPE_DEPTH).toBeGreaterThan(p.steps);
      } else if (p.game === 'gomoku') {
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

  it('题库从易到难：每章十题，题号顺着往下排，四种题都有', () => {
    for (const game of ['gomoku', 'go'] as const) {
      const g = all.filter((p) => p.game === game);
      g.forEach((p, i) => {
        expect(p.order).toBe(i);
        expect(p.chapter).toBe(Math.floor(i / 10));
      });
      expect(g[0].level).toBe(1);
      expect(g.at(-1)!.level).toBe(3);
    }
    for (const k of ['vcf', 'defend', 'capture', 'escape']) expect(all.some((p) => p.kind === k), k).toBe(true);
  });

  it('防守题、逃子题下错了不算', () => {
    for (const kind of ['defend', 'escape'] as const) {
      const p = all.find((x) => x.kind === kind)!;
      const s = new PuzzleSession(p);
      const far = Array.from({ length: p.size * p.size }, (_, i) => i).find((i) => s.canPlay(i) && i !== p.line[0] && !s.puzzle.b.includes(i))!;
      expect(s.play(far).kind, kind).toBe('wrong');
      expect(s.done).toBe(false);
      expect(s.play(p.line[0]).kind, kind).toBe('solved');
      expect(s.done).toBe(true);
    }
  });

  it('走错一手不会被当成对的，局面也不变', () => {
    const p = all.find((x) => x.kind === 'vcf')!;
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
    const today = dayKey();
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
  it('五子棋五课，围棋八课', () => {
    expect(LESSONS.gomoku).toHaveLength(5);
    expect(LESSONS.go).toHaveLength(8);
  });

  const goBoard = (l: (typeof LESSONS.go)[number], extra: string[] = []) => {
    const s = newGo(l.size);
    for (const x of [...l.b, ...extra]) s.board[at(x, l.size)] = 1;
    for (const x of l.w) s.board[at(x, l.size)] = 2;
    return s;
  };

  it('围地：堵上口子以后没有公共点，两边的地都算得清', () => {
    const l = LESSONS.go[5];
    const open = countArea(goBoard(l).board, l.size, [], KOMI);
    const shut = countArea(goBoard(l, l.accept).board, l.size, [], KOMI);
    expect(shut.black + shut.white).toBe(81);
    expect(shut.black).toBeGreaterThan(open.black);
  });

  it('两只眼：答案下完白棋两只眼都下不进去；下别处就被点死', () => {
    const l = LESSONS.go[6];
    const eyes = l.after!.map((x) => at(x, l.size));
    const alive = goBoard(l, l.accept);
    alive.toMove = 2;
    for (const e of eyes) expect(isLegal(alive, e)).toBe(false);
    // 黑棋下在旁边，白棋占中间：黑棋提不掉它、自己也只剩一只眼
    for (const e of l.after!) {
      const s = goBoard(l, [e]);
      s.toMove = 2;
      playGo(s, at(l.accept![0], l.size));
      expect(s.board[at(l.accept![0], l.size)]).toBe(2);
      const g = groupAt(s.board, l.size, at(e, l.size));
      expect(g.libs).toHaveLength(1);
    }
  });

  it('数地盘：没有公共点，死子去掉以后黑棋赢', () => {
    const l = LESSONS.go[7];
    const c = countArea(goBoard(l).board, l.size, l.dead!.map((x) => at(x, l.size)), KOMI);
    expect([c.black, c.white, c.margin]).toEqual([46, 35, 3.5]);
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
          kind: game === 'gomoku' ? 'vcf' : 'capture',
          steps: l.steps!,
          moves: l.steps!,
          order: 0,
          chapter: 0,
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

describe('五子棋题：不死认一条答案', () => {
  const p = all.find((x) => x.id === 'g138')!;
  const N = 15;

  it('做活三也能赢：算对，白棋顽强地应，按提示能下完', () => {
    const s = new PuzzleSession(p);
    const r = s.play(5 * N + 6);
    expect(r.kind).toBe('right');
    expect(r.slow).toBe(true);
    expect(r.reply).toBeGreaterThanOrEqual(0);
    for (let k = 0; k < 6 && !s.done; k++) expect(['right', 'solved']).toContain(s.play(s.hint()).kind);
    expect(s.done).toBe(true);
    expect(s.total).toBeGreaterThan(p.moves);
  });

  it('白棋冲四不挡，自己去冲四：不行', () => {
    // 活三，指定白棋在 (5,2) 反冲四：只能挡 (4,1)
    const s = new PuzzleSession({ ...p, alt: [[5 * N + 6, 2 * N + 5]] });
    expect(s.play(5 * N + 6).reply).toBe(2 * N + 5);
    expect(s.hint()).toBe(N + 4);
    expect(s.play(p.line[0]).kind).toBe('wrong');
    expect(s.play(N + 4).kind).toBe('right');
  });

  const vcf = all.filter((x) => x.game === 'gomoku' && x.kind === 'vcf');

  it('离线表盖住每一道冲四题（重新出题后要重跑 gen-gomoku-alts.ts）', () => {
    expect(vcf.filter((x) => !(x.id in altTable)).map((x) => x.id)).toEqual([]);
  });

  it('抽查表里的赢法：判对，白棋照表应，照着提示走绝不会又被判错', () => {
    let n = 0;
    for (const [i, q] of vcf.entries()) {
      const alt = q.alt ?? [];
      if (!alt.length || i % 4) continue;
      const [m, w] = alt[i % alt.length];
      const s = new PuzzleSession(q);
      const r = s.play(m);
      expect([q.id, r.kind, r.reply]).toEqual([q.id, 'right', w]);
      expect(s.hint(), q.id).toBeGreaterThanOrEqual(0);
      for (let k = 0; k < 14 && !s.done; k++) {
        const h = s.hint();
        if (h < 0) break;
        expect(['right', 'solved'], q.id).toContain(s.play(h).kind);
      }
      n++;
    }
    expect(n).toBeGreaterThan(20);
  }, 60_000);

  it('没有威胁的一手照样判错，题解那一手照旧', () => {
    // (10,2)：离线深搜过，白棋化解得了
    const no = 2 * N + 10;
    expect(p.alt!.some(([m]) => m === no)).toBe(false);
    expect(new PuzzleSession(p).play(no).kind).toBe('wrong');
    const s = new PuzzleSession(p);
    expect(s.play(p.line[0]).slow).toBeFalsy();
  });
});
