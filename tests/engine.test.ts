import { describe, expect, it } from 'vitest';
import { Engine, F_WIN, mulberry32 } from '../src/ai/engine.ts';
import { LEVELS as SETTINGS } from '../src/ai/levels.ts';
import { BLACK, WHITE, SIZE, colorOfMove, replay, toIndex, type Color } from '../src/game/rules.ts';

// 走神是故意的，考基本功时先关掉
const LEVELS = SETTINGS.map((l) => ({ ...l, slip: 0 }));
const at = (x: number, y: number) => toIndex(x, y);
const CORNERS = [at(0, 0), at(14, 0), at(0, 14), at(14, 14), at(0, 7), at(14, 7)];

function interleave(blacks: number[], whites: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.max(blacks.length, whites.length); i++) {
    if (i < blacks.length) out.push(blacks[i]);
    if (i < whites.length) out.push(whites[i]);
  }
  return out;
}

function engineAt(moves: number[]): Engine {
  const e = new Engine(SIZE);
  e.setPosition(moves);
  return e;
}

function hasWinPoint(e: Engine, c: Color): boolean {
  for (let i = 0; i < SIZE * SIZE; i++) if (e.flagsAt(i, c) & F_WIN) return true;
  return false;
}

describe('AI 基本功', () => {
  // 黑：横向活四 (5..8,7)；白：零散的角
  const blackFour = interleave([5, 6, 7, 8].map((x) => at(x, 7)), CORNERS.slice(0, 4));

  it('能成五就成五（中级以上必然，初级也不会漏）', () => {
    // 白刚下完，轮到黑
    for (const level of [2, 3, 4, 5, 6]) {
      const e = engineAt(blackFour);
      const m = e.choose(BLACK, LEVELS[level - 1], mulberry32(level));
      expect([at(4, 7), at(9, 7)]).toContain(m);
    }
  });

  it('对方冲四一定挡', () => {
    // 黑：(5..8,7) 被白 (4,7) 挡住一头；轮到白
    const moves = interleave(
      [5, 6, 7, 8].map((x) => at(x, 7)),
      [at(4, 7), at(0, 0), at(14, 0)],
    );
    for (const level of [3, 4, 5, 6]) {
      const e = engineAt(moves);
      expect(e.choose(WHITE, LEVELS[level - 1], mulberry32(level))).toBe(at(9, 7));
    }
  });

  it('对方活三要从里侧挡住，挡完对方不再有活四点', () => {
    // 黑：(5,7)(6,7)(7,7) 两头都空；轮到白
    const moves = interleave([5, 6, 7].map((x) => at(x, 7)), [at(0, 0), at(14, 14)]);
    for (const level of [3, 4, 5, 6]) {
      const e = engineAt(moves);
      const m = e.choose(WHITE, LEVELS[level - 1], mulberry32(level));
      expect([at(4, 7), at(8, 7)]).toContain(m);
      e.setPosition([...moves, m]);
      expect(hasWinPoint(e, BLACK)).toBe(false);
    }
  });

  it('能找到"冲四 + 活三"的杀法', () => {
    // 黑：横 (4,7)(5,7)(6,7) 被白 (3,7) 挡；竖 (7,8)(7,9)。下 (7,7) 同时成冲四和活三
    const blacks = [at(4, 7), at(5, 7), at(6, 7), at(7, 8), at(7, 9)];
    const whites = [at(3, 7), at(0, 0), at(14, 0), at(0, 14), at(14, 14)];
    const moves = interleave(blacks, whites);
    expect(colorOfMove(moves.length)).toBe(BLACK);
    expect(engineAt(moves).findVcf(BLACK)).toBe(at(7, 7));
    for (const level of [3, 4, 5, 6]) {
      expect(engineAt(moves).choose(BLACK, LEVELS[level - 1], mulberry32(level))).toBe(at(7, 7));
    }
  });

  it('找得到两步以上的连续冲四', () => {
    // 斜线 (4,4)(5,5)(6,6) 被白 (3,3) 挡；竖线 (7,9)(7,10) 被白 (7,11) 挡；
    // 反斜线 (8,7)(9,6)(10,5) 被白 (11,4) 挡。一开始没有任何一步能直接成双四，
    // 要先在 (7,7) 或 (7,8) 冲四逼白挡，下一手才出现双四。
    const blacks = [at(4, 4), at(5, 5), at(6, 6), at(7, 9), at(7, 10), at(8, 7), at(9, 6), at(10, 5)];
    const whites = [at(3, 3), at(7, 11), at(11, 4), at(0, 0), at(14, 0), at(0, 14), at(14, 14), at(0, 7)];
    const moves = interleave(blacks, whites);
    expect(colorOfMove(moves.length)).toBe(BLACK);
    const e = engineAt(moves);
    expect(hasWinPoint(e, BLACK)).toBe(false);
    expect([at(7, 7), at(7, 8)]).toContain(e.findVcf(BLACK));
    // 双方都用大师档下完，黑应该在几手内赢
    const played = [...moves];
    for (let i = 0; i < 10; i++) {
      const c = colorOfMove(played.length);
      played.push(engineAt(played).choose(c, LEVELS[5], mulberry32(i)));
      const r = replay(played).result;
      if (r) {
        expect(r.winner).toBe(BLACK);
        expect(played.length - moves.length).toBeLessThanOrEqual(7);
        return;
      }
    }
    throw new Error('10 手内没有分出胜负');
  });

  it('各档位在随机局面里都只走空点，且不超时', () => {
    const rng = mulberry32(42);
    for (let trial = 0; trial < 6; trial++) {
      // 生成一个随机但合法、尚未分胜负的局面
      const moves: number[] = [];
      while (moves.length < 16) {
        const x = 3 + Math.floor(rng() * 9);
        const y = 3 + Math.floor(rng() * 9);
        const m = at(x, y);
        if (moves.includes(m)) continue;
        if (replay([...moves, m]).result) continue;
        moves.push(m);
      }
      for (const cfg of LEVELS) {
        const e = engineAt(moves);
        const t0 = performance.now();
        const m = e.choose(colorOfMove(moves.length), cfg, rng);
        const ms = performance.now() - t0;
        expect(moves).not.toContain(m);
        expect(m).toBeGreaterThanOrEqual(0);
        expect(m).toBeLessThan(SIZE * SIZE);
        expect(ms).toBeLessThan((cfg.timeMs ?? 500) * 2 + 1500);
      }
    }
  });

  it('开局：执黑下天元，执白贴着下', () => {
    const e = new Engine(SIZE);
    expect(e.choose(BLACK, LEVELS[5])).toBe(at(7, 7));
    e.setPosition([at(7, 7)]);
    const m = e.choose(WHITE, LEVELS[5], mulberry32(1));
    const [x, y] = [m % SIZE, Math.floor(m / SIZE)];
    expect(Math.max(Math.abs(x - 7), Math.abs(y - 7))).toBe(1);
  });
});
