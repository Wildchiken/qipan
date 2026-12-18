import { describe, expect, it } from 'vitest';
import { BLACK, WHITE } from '../src/game/rules.ts';
import { ataris, captureResult, groupAt, isLegal, newGo, playGo, replayGo, whyIllegal, type GoState } from '../src/go/rules.ts';

const N = 9;
const P = (x: number, y: number) => y * N + x;

/** 摆一个局面（不按顺序，直接放子），再指定该谁下 */
function setup(b: [number, number][], w: [number, number][], toMove = BLACK as 1 | 2): GoState {
  const s = newGo(N);
  for (const [x, y] of b) s.board[P(x, y)] = BLACK;
  for (const [x, y] of w) s.board[P(x, y)] = WHITE;
  s.toMove = toMove;
  return s;
}

describe('围棋规则', () => {
  it('四面围住提一子，计入吃子数', () => {
    const s = setup([[4, 3], [3, 4], [5, 4]], [[4, 4]]);
    const taken = playGo(s, P(4, 5));
    expect(taken).toEqual([P(4, 4)]);
    expect(s.board[P(4, 4)]).toBe(0);
    expect(s.captures[BLACK]).toBe(1);
    expect(s.toMove).toBe(WHITE);
  });

  it('角上两口气、边上三口气', () => {
    const s = setup([], [[0, 0], [4, 0]]);
    expect(groupAt(s.board, N, P(0, 0)).libs.length).toBe(2);
    expect(groupAt(s.board, N, P(4, 0)).libs.length).toBe(3);
  });

  it('一块棋一起提', () => {
    // 白 (3,4)(4,4) 两子，黑围住
    const s = setup([[3, 3], [4, 3], [2, 4], [5, 4], [3, 5]], [[3, 4], [4, 4]]);
    const taken = playGo(s, P(4, 5));
    expect(taken.sort()).toEqual([P(3, 4), P(4, 4)].sort());
    expect(s.captures[BLACK]).toBe(2);
  });

  it('不能自杀', () => {
    const s = setup([], [[1, 0], [0, 1]]);
    expect(whyIllegal(s, P(0, 0))).toBe('suicide');
  });

  it('能提子的"自杀"不算自杀', () => {
    // 白 (1,0) 只剩 (0,0) 一口气，黑下 (0,0) 虽然自己没气但先提掉白子
    const s = setup([[2, 0], [1, 1]], [[1, 0], [0, 1]]);
    s.board[P(0, 2)] = BLACK;
    expect(isLegal(s, P(0, 0))).toBe(true);
    const taken = playGo(s, P(0, 0));
    expect(taken).toContain(P(1, 0));
  });

  it('打劫：不能马上提回，隔一手可以', () => {
    // . B W .
    // B W . W
    // . B W .
    const s = setup([[1, 0], [0, 1], [1, 2]], [[2, 0], [1, 1], [3, 1], [2, 2]]);
    const taken = playGo(s, P(2, 1));
    expect(taken).toEqual([P(1, 1)]);
    expect(s.ko).toBe(P(1, 1));
    expect(whyIllegal(s, P(1, 1))).toBe('ko');
    playGo(s, P(6, 6)); // 白找劫
    playGo(s, P(7, 7)); // 黑应
    expect(isLegal(s, P(1, 1))).toBe(true);
  });

  it('打吃提示：只剩一口气的子和那口气', () => {
    const s = setup([[4, 3], [3, 4], [5, 4]], [[4, 4]]);
    const a = ataris(s.board, N);
    expect(a.stones).toEqual([P(4, 4)]);
    expect(a.libs).toEqual([P(4, 5)]);
  });

  it('吃子围棋：先吃够目标的赢', () => {
    const s = setup([[4, 3], [3, 4], [5, 4]], [[4, 4]]);
    expect(captureResult(s, 1)).toBeNull();
    playGo(s, P(4, 5));
    expect(captureResult(s, 1)).toEqual({ winner: BLACK, reason: 'capture' });
    expect(captureResult(s, 3)).toBeNull();
  });

  it('整盘回放，不合法的棋谱抛错', () => {
    const s = replayGo([P(4, 4), P(4, 3), P(3, 3)], N);
    expect(s.toMove).toBe(WHITE);
    expect(() => replayGo([P(4, 4), P(4, 4)], N)).toThrow();
  });
});

describe('吃子围棋棋谱链接', () => {
  it('路数、目标、提子胜负和认输都能还原', async () => {
    const { encodeGame, decodeGame } = await import('../src/game/share-code.ts');
    const moves = [P(4, 4), P(4, 3), P(3, 3), P(8, 8), P(5, 3), P(0, 8), P(4, 2)];
    const code = encodeGame({ moves, result: { winner: BLACK, reason: 'capture' }, black: '墨翁', white: null, date: Date.now(), go: { size: 9, target: 1 } });
    const g = decodeGame(code)!;
    expect(g.go).toEqual({ size: 9, target: 1 });
    expect(g.moves).toEqual(moves);
    expect(g.result).toEqual({ winner: BLACK, reason: 'capture' });
    expect(g.black).toBe('墨翁');

    const short = [24, 17, 16, 48]; // 7 路棋盘上的四手
    const r = decodeGame(encodeGame({ moves: short, result: { winner: WHITE, reason: 'resign' }, black: null, white: null, date: Date.now(), go: { size: 7, target: 3 } }))!;
    expect(r.go).toEqual({ size: 7, target: 3 });
    expect(r.result).toEqual({ winner: WHITE, reason: 'resign' });
    // 五子棋链接不受影响
    expect(decodeGame(encodeGame({ moves: [112], result: null, black: null, white: null, date: Date.now() }))?.go).toBeUndefined();
  });
});
