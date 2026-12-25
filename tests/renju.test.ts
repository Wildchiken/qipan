import { describe, expect, it } from 'vitest';
import { BLACK, WHITE, SIZE, fiveThrough, forbiddenAt, forbiddenPoints, legalFor } from '../src/game/rules.ts';

/** 摆一个局面：b/w 是 [x, y] 列表（左上角为 0,0） */
function board(b: [number, number][], w: [number, number][] = []): Uint8Array {
  const a = new Uint8Array(SIZE * SIZE);
  for (const [x, y] of b) a[y * SIZE + x] = BLACK;
  for (const [x, y] of w) a[y * SIZE + x] = WHITE;
  return a;
}
const at = (x: number, y: number) => y * SIZE + x;

describe('黑棋禁手', () => {
  it('三三', () => {
    const b = board([[6, 7], [7, 7], [8, 5], [8, 6]]);
    expect(forbiddenAt(b, at(8, 7))).toBe('three-three');
    expect(forbiddenPoints(b)).toContain(at(8, 7));
  });

  it('一边被挡住的三不算活三', () => {
    const b = board([[6, 7], [7, 7], [8, 5], [8, 6]], [[5, 7], [9, 7]]);
    expect(forbiddenAt(b, at(8, 7))).toBeNull();
  });

  it('跳三也算活三', () => {
    // 横：6 . 8(p) 9 ；竖：两子
    const b = board([[6, 7], [8, 7], [9, 5], [9, 6]]);
    // p = (9,7)：横 6 _ 8 9 是跳活三，竖 5 6 7 是活三
    expect(forbiddenAt(b, at(9, 7))).toBe('three-three');
  });

  it('做不成活四的三（两头一下就长连）不算活三', () => {
    const b = board([[5, 7], [6, 7], [2, 7], [10, 7], [7, 5], [7, 6]]);
    expect(forbiddenAt(b, at(7, 7))).toBeNull();
    const b2 = board([[5, 7], [6, 7], [7, 5], [7, 6]]);
    expect(forbiddenAt(b2, at(7, 7))).toBe('three-three');
  });

  it('四四（两条线）', () => {
    const b = board([[4, 7], [5, 7], [6, 7], [7, 4], [7, 5], [7, 6]]);
    expect(forbiddenAt(b, at(7, 7))).toBe('four-four');
  });

  it('四四（同一条线上）', () => {
    const b = board([[2, 7], [3, 7], [4, 7], [8, 7], [9, 7], [10, 7]]);
    expect(forbiddenAt(b, at(6, 7))).toBe('four-four');
  });

  it('长连', () => {
    const b = board([[2, 7], [3, 7], [4, 7], [6, 7], [7, 7]]);
    expect(forbiddenAt(b, at(5, 7))).toBe('overline');
  });

  it('成五优先于禁手', () => {
    const b = board([[3, 7], [4, 7], [5, 7], [6, 7], [7, 4], [7, 5], [7, 6]]);
    expect(forbiddenAt(b, at(7, 7))).toBeNull();
  });

  it('四三不是禁手', () => {
    const b = board([[4, 7], [5, 7], [6, 7], [7, 5], [7, 6]]);
    expect(forbiddenAt(b, at(7, 7))).toBeNull();
  });

  it('白棋不受限制；自由规则也不受限制', () => {
    const b = board([[6, 7], [7, 7], [8, 5], [8, 6]]);
    expect(legalFor(b, at(8, 7), WHITE, 'renju')).toBe(true);
    expect(legalFor(b, at(8, 7), BLACK, 'free')).toBe(true);
    expect(legalFor(b, at(8, 7), BLACK, 'renju')).toBe(false);
  });

  it('职业规则下黑棋长连不算赢，白棋长连算赢', () => {
    const b = board([[2, 7], [3, 7], [4, 7], [5, 7], [6, 7], [7, 7]]);
    expect(fiveThrough(b, at(4, 7), SIZE, 'renju')).toBeNull();
    expect(fiveThrough(b, at(4, 7), SIZE, 'free')).not.toBeNull();
    const w = new Uint8Array(SIZE * SIZE);
    for (let x = 2; x <= 7; x++) w[at(x, 7)] = WHITE;
    expect(fiveThrough(w, at(4, 7), SIZE, 'renju')).not.toBeNull();
  });
});

describe('职业规则的复盘和棋谱链接', async () => {
  const { analyzeGame } = await import('../src/ai/analysis.ts');
  const { decodeGame, encodeGame } = await import('../src/game/share-code.ts');
  // 黑 7,7 6,7 8,5 8,6；白子在四个角。轮到黑：8,7 是三三
  const moves = [at(7, 7), at(0, 0), at(6, 7), at(14, 0), at(8, 5), at(0, 14), at(8, 6), at(14, 14), at(3, 12)];

  it('自由规则会推荐三三点，职业规则不会；开局摆子不评', () => {
    const free = analyzeGame(moves, undefined, { timeMs: 80, maxDepth: 4 });
    const renju = analyzeGame(moves, undefined, { timeMs: 80, maxDepth: 4, rule: 'renju', openEnd: 3 });
    expect(free.notes[8].best).toBe(at(8, 7));
    expect(renju.notes[8].best).not.toBe(at(8, 7));
    for (let i = 0; i < 3; i++) expect(renju.notes[i].tag).toBe('');
  });

  it('链接带上规则、开局手数和超时', () => {
    const code = encodeGame({ moves, result: { winner: 2, reason: 'timeout' }, black: null, white: null, date: Date.now(), rule: 'renju', openEnd: 5 });
    const g = decodeGame(code)!;
    expect(g.rule).toBe('renju');
    expect(g.openEnd).toBe(5);
    expect(g.result).toEqual({ winner: 2, reason: 'timeout' });
    const old = decodeGame(encodeGame({ moves, result: { winner: 0, reason: 'agreed' }, black: null, white: null, date: Date.now() }))!;
    expect(old.rule).toBeUndefined();
    expect(old.result).toEqual({ winner: 0, reason: 'agreed' });
  });

  it('和电脑下的职业规则没有摆子开局：链接里也记得住', () => {
    const moves = [at(7, 7), at(8, 8), at(6, 7), at(5, 5)];
    const g = decodeGame(encodeGame({ moves, result: { winner: 2, reason: 'resign' }, black: null, white: null, date: Date.now(), rule: 'renju', openEnd: 0 }))!;
    expect(g.rule).toBe('renju');
    expect(g.openEnd).toBe(0);
    expect(g.result?.winner).toBe(2);
  });
});
