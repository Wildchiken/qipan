import { describe, expect, it } from 'vitest';
import { BLACK, WHITE } from '../src/game/rules.ts';
import { mulberry32 } from '../src/ai/engine.ts';
import { chooseGoMove, type GoLevel } from '../src/go/ai.ts';
import { captureResult, isLegal, newGo, playGo, type GoState } from '../src/go/rules.ts';

const N = 9;
const P = (x: number, y: number) => y * N + x;

function setup(b: [number, number][], w: [number, number][], toMove = BLACK as 1 | 2): GoState {
  const s = newGo(N);
  for (const [x, y] of b) s.board[P(x, y)] = BLACK;
  for (const [x, y] of w) s.board[P(x, y)] = WHITE;
  s.toMove = toMove;
  return s;
}

/** 两档电脑对下一盘，返回胜方 */
function match(black: GoLevel, white: GoLevel, seed: number, target = 3): number {
  const rng = mulberry32(seed);
  const s = newGo(N);
  for (let n = 0; n < 160; n++) {
    const r = captureResult(s, target);
    if (r) return r.winner;
    const m = chooseGoMove(s, target, s.toMove === BLACK ? black : white, rng);
    if (m < 0 || !isLegal(s, m)) return 0;
    playGo(s, m);
  }
  return 0;
}

describe('吃子围棋电脑', () => {
  it('三档都会提掉只剩一口气的子', () => {
    for (const lv of [1, 2, 3] as GoLevel[]) {
      const s = setup([[4, 3], [3, 4], [5, 4]], [[4, 4]]);
      expect(chooseGoMove(s, 1, lv, mulberry32(lv))).toBe(P(4, 5));
    }
  });

  it('普通和进阶被叫吃会逃', () => {
    // 白 (4,4) 被黑三面围住，轮到白：应该长到 (4,5)
    for (const lv of [2, 3] as GoLevel[]) {
      const s = setup([[4, 3], [3, 4], [5, 4], [0, 0]], [[4, 4]], WHITE);
      expect(chooseGoMove(s, 5, lv, mulberry32(9))).toBe(P(4, 5));
    }
  });

  it('高档赢低档（各下 6 盘，先吃 3 子）', { timeout: 120_000 }, () => {
    let w2 = 0;
    let w3 = 0;
    for (let k = 0; k < 6; k++) {
      // 轮换先后手
      const a = k % 2 ? match(1, 2, k + 1) : match(2, 1, k + 1);
      if ((k % 2 ? WHITE : BLACK) === a) w2++;
      const b = k % 2 ? match(2, 3, k + 11) : match(3, 2, k + 11);
      if ((k % 2 ? WHITE : BLACK) === b) w3++;
    }
    expect(w2).toBeGreaterThanOrEqual(5);
    expect(w3).toBeGreaterThanOrEqual(4);
  });
});
