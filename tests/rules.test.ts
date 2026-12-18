import { describe, expect, it } from 'vitest';
import { BLACK, WHITE, coordName, fiveThrough, replay, SIZE, toIndex } from '../src/game/rules.ts';

const at = (x: number, y: number) => toIndex(x, y);

/** 依次给出黑棋和白棋的落点，交替排成棋谱 */
function interleave(blacks: number[], whites: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < Math.max(blacks.length, whites.length); i++) {
    if (i < blacks.length) out.push(blacks[i]);
    if (i < whites.length) out.push(whites[i]);
  }
  return out;
}

describe('规则', () => {
  it('横、竖、两条斜线都能判五', () => {
    const lines = [
      [0, 1, 2, 3, 4].map((i) => at(3 + i, 7)),
      [0, 1, 2, 3, 4].map((i) => at(7, 2 + i)),
      [0, 1, 2, 3, 4].map((i) => at(2 + i, 2 + i)),
      [0, 1, 2, 3, 4].map((i) => at(2 + i, 12 - i)),
    ];
    for (const blacks of lines) {
      const whites = [at(0, 0), at(14, 0), at(0, 14), at(14, 14)];
      const { result } = replay(interleave(blacks, whites));
      expect(result?.winner).toBe(BLACK);
      expect(result?.reason).toBe('five');
      expect(result?.line?.length).toBe(5);
    }
  });

  it('长连也算赢', () => {
    const board = new Uint8Array(SIZE * SIZE);
    for (const x of [3, 4, 5, 7, 8]) board[at(x, 5)] = WHITE;
    board[at(6, 5)] = WHITE;
    expect(fiveThrough(board, at(6, 5))?.length).toBe(6);
  });

  it('行尾和下一行开头不会连成一条线', () => {
    const board = new Uint8Array(SIZE * SIZE);
    for (const x of [11, 12, 13, 14]) board[at(x, 3)] = BLACK;
    board[at(0, 4)] = BLACK;
    expect(fiveThrough(board, at(0, 4))).toBeNull();
    expect(fiveThrough(board, at(14, 3))).toBeNull();
  });

  it('非法棋谱会报错', () => {
    expect(() => replay([at(7, 7), at(7, 7)])).toThrow();
    expect(() => replay([-1])).toThrow();
    expect(() => replay([SIZE * SIZE])).toThrow();
    const win = interleave(
      [0, 1, 2, 3, 4].map((i) => at(i, 0)),
      [0, 1, 2, 3].map((i) => at(i, 5)),
    );
    expect(() => replay([...win, at(9, 9)])).toThrow();
  });

  it('下满没有五连是和棋', () => {
    const blacks: number[] = [];
    const whites: number[] = [];
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) ((x + 2 * y) % 4 < 2 ? blacks : whites).push(at(x, y));
    }
    expect(blacks.length - whites.length).toBe(1);
    const { result } = replay(interleave(blacks, whites));
    expect(result).toEqual({ winner: 0, reason: 'draw' });
  });

  it('棋谱坐标', () => {
    expect(coordName(at(7, 7))).toBe('H8');
    expect(coordName(at(0, 14))).toBe('A1');
    expect(coordName(at(14, 0))).toBe('P15');
  });
});
