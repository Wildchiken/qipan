import { beforeEach, describe, expect, it } from 'vitest';
import { loadPuzzles } from '../src/puzzles/data.ts';
import { explain } from '../src/puzzles/explain.ts';
import { PuzzleSession } from '../src/puzzles/session.ts';
import { clearMissed, markMissed, markSolved, missedIds, solvedIds } from '../src/store/puzzles.ts';

const all = await loadPuzzles();
const sample = all.filter((_, i) => i % 6 === 0);

describe('解开以后的讲解', () => {
  it('正解：棋盘和做题时一致；最后一手说清结果；冲四题里黑棋每一手都逼着白棋应', () => {
    for (const p of all.filter((_, i) => i % 10 === 0)) {
      const s = new PuzzleSession(p);
      for (let k = 0; k < p.moves && !s.done; k++) s.play(s.hint());
      expect(s.done, p.id).toBe(true);
      const steps = explain(p, s.moves);
      const last = steps[steps.length - 1];
      expect(steps.length, p.id).toBe(s.moves.length + 1);
      expect([...last.stones], p.id).toEqual([...s.stones()]);
      expect({ vcf: ['xpFive'], defend: ['xpDefend'], capture: ['xpTaken'], escape: ['xpEscape', 'xpEscapeTake'] }[p.kind], p.id).toContain(last.key);
      if (p.kind !== 'vcf') continue;
      steps.slice(1, -1).forEach((x, i) => {
        expect(i % 2 ? ['xpWBlock', 'xpWBlockFour'] : ['xpFour', 'xpTwoFives', 'xpBlockAndFour'], p.id).toContain(x.key);
      });
    }
  }, 30_000);
});

describe('下错时白棋的应手', () => {
  it('给出来的点都能下，而且做题的局面不变', () => {
    let shown = 0;
    let wrong = 0;
    for (const p of sample) {
      const s = new PuzzleSession(p);
      const before = [...s.stones()];
      const empty = before.flatMap((c, i) => (c ? [] : [i]));
      // 每道题随便找几个远近不同的空点试
      for (const k of [0, 0.37, 0.71]) {
        const m = empty[Math.floor(k * empty.length)];
        const r = s.play(m);
        if (r.kind !== 'wrong') break;
        wrong++;
        expect([...s.stones()], p.id).toEqual(before);
        if (r.answer === undefined) continue;
        shown++;
        expect(before[r.answer], p.id).toBe(0);
        expect(r.answer, p.id).not.toBe(m);
      }
    }
    expect(wrong).toBeGreaterThan(100);
    expect(shown / wrong).toBeGreaterThan(0.9);
  });
});

describe('错题本', () => {
  beforeEach(() => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  });
  it('做错进、做对出，不影响解题进度', () => {
    markMissed('a');
    markSolved('a', false);
    markMissed('b');
    expect(new Set(missedIds())).toEqual(new Set(['a', 'b']));
    clearMissed('a');
    expect(missedIds()).toEqual(['b']);
    expect(solvedIds().has('a')).toBe(true);
  });
});
