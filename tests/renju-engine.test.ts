import { describe, expect, it } from 'vitest';
import { Engine, mulberry32 } from '../src/ai/engine.ts';
import { LEVELS } from '../src/ai/levels.ts';
import { BLACK, SIZE, WHITE, colorOfMove, fiveThrough, forbiddenPoints, legalFor, other, replay, toIndex } from '../src/game/rules.ts';

const at = (x: number, y: number) => toIndex(x, y);
type Inside = { legal(p: number, c: number): boolean };

function randomGame(rng: () => number, n: number): number[] {
  const moves: number[] = [];
  while (moves.length < n) {
    const m = at(3 + Math.floor(rng() * 9), 3 + Math.floor(rng() * 9));
    if (!moves.includes(m)) moves.push(m);
  }
  return moves;
}

describe('电脑按职业规则下', () => {
  it('引擎认的禁手和能成五的点，跟规则判定一模一样（随机局面）', () => {
    const rng = mulberry32(7);
    const e = new Engine(SIZE);
    for (let g = 0; g < 250; g++) {
      const moves = randomGame(rng, 12 + Math.floor(rng() * 40));
      e.setPosition(moves, 'renju');
      // 落下又撤回，增量更新也要对
      const extra = Array.from({ length: 225 }, (_, i) => i).filter((i) => !moves.includes(i)).slice(40, 43);
      for (const x of extra) e.play(x, BLACK);
      for (const _ of extra) e.undo();
      const b = new Uint8Array(225);
      moves.forEach((m, n) => (b[m] = colorOfMove(n)));
      const banned = new Set(forbiddenPoints(b));
      const five = new Set(e.fivePoints(BLACK));
      for (let i = 0; i < 225; i++) {
        if (b[i]) continue;
        expect((e as unknown as Inside).legal(e.pad(i), 1), `第 ${g} 局 ${i}`).toBe(!banned.has(i));
        b[i] = BLACK;
        expect(five.has(i)).toBe(!!fiveThrough(b, i, SIZE, 'renju'));
        b[i] = 0;
      }
    }
  });

  it('六档互相下，黑棋一手禁手都没有，也不超时', () => {
    const rng = mulberry32(11);
    const e = new Engine(SIZE);
    for (const [k, cfg] of LEVELS.entries()) {
      const fast = { ...cfg, timeMs: Math.min(cfg.timeMs ?? 0, 60) };
      const moves = randomGame(rng, 3);
      while (!replay(moves, SIZE, 'renju').result && moves.length < 90) {
        const c = colorOfMove(moves.length);
        e.setPosition(moves, 'renju');
        const m = e.choose(c, fast, rng);
        expect(legalFor(replay(moves, SIZE, 'renju').board, m, c, 'renju'), `${k + 1} 档第 ${moves.length + 1} 手`).toBe(true);
        moves.push(m);
      }
    }
  }, 60000);

  it('黑棋必须挡的点是禁手：白棋冲四直接赢，黑棋也知道自己输了', () => {
    // 白 3 子横着，冲四后黑棋只能挡 (7,7)；那里竖、斜各有两颗黑子，是三三
    const black = [at(7, 5), at(7, 6), at(5, 5), at(6, 6), at(2, 7)];
    const white = [at(3, 7), at(4, 7), at(5, 7), at(0, 14), at(14, 0)];
    const e = new Engine(SIZE);
    e.setStones(black, white, 'renju');
    e.play(at(6, 7), WHITE);
    expect(e.fivePoints(WHITE)).toEqual([at(7, 7)]);
    expect((e as unknown as Inside).legal(e.pad(at(7, 7)), 1)).toBe(false);
    e.undo();
    expect(e.findVcf(WHITE)).toBe(at(6, 7));
    e.setStones(black, white);
    expect(e.findVcf(WHITE)).toBe(-1);
    expect(other(WHITE)).toBe(BLACK);
  });

  it('长连不算黑棋赢：不会去下六连，自由规则会', () => {
    const black = [at(3, 7), at(4, 7), at(5, 7), at(7, 7), at(8, 7)];
    const white = [at(0, 0), at(0, 2), at(0, 4), at(0, 6), at(2, 14)];
    const e = new Engine(SIZE);
    e.setStones(black, white);
    expect(e.choose(BLACK, LEVELS[5], mulberry32(1))).toBe(at(6, 7));
    e.setStones(black, white, 'renju');
    expect(e.choose(BLACK, LEVELS[5], mulberry32(1))).not.toBe(at(6, 7));
  });
});
