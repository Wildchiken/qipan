// AI 分析的导入：分享链接、SGF、坐标串，以及读不出来时怎么说。

import { describe, expect, it } from 'vitest';
import { BLACK, WHITE, coordName, toIndex } from '../src/game/rules.ts';
import { encodeGame } from '../src/game/share-code.ts';
import { PASS } from '../src/go/rules.ts';
import { goStates } from '../src/lab/state.ts';
import { decodeText, isPlain, parseGame, type Line } from '../src/lab/import.ts';

const g15 = { game: 'gomoku', size: 15 } as const;
const go9 = { game: 'go', size: 9 } as const;
const ok = (x: ReturnType<typeof parseGame>): Line => {
  if (typeof x === 'string') throw new Error(x);
  return x;
};

describe('导入', () => {
  it('分享链接：两种棋都认，吃子的不收', () => {
    const date = Date.now();
    const a = ok(parseGame(`来看这盘 https://shoutan.mostone.net/g/${encodeGame({ moves: [112, 113, 97], result: null, black: '云守', white: null, date })} 哈`, go9));
    expect([a.game, a.size, a.plies.length, a.black, isPlain(a)]).toEqual(['gomoku', 15, 3, '云守', true]);
    const b = ok(parseGame(encodeGame({ moves: [40, 41, PASS], result: null, black: null, white: null, date, go: { size: 9, target: 0 } }), g15));
    expect([b.game, b.size, b.plies[2].i]).toEqual(['go', 9, PASS]);
    expect(parseGame(`/g/${encodeGame({ moves: [40, 41], result: null, black: null, white: null, date, go: { size: 9, target: 5 } })}`, g15)).toBe('capture');
  });

  it('SGF：只走主线，注释里的括号不碍事，停一手', () => {
    const l = ok(parseGame('(;GM[1]FF[4]SZ[19]PB[甲]PW[乙\\]丙];B[pd]C[好 (a) \\] ;W[aa]](;W[dp];B[tt])(;W[dd];B[qq]))', g15));
    expect(l.plies.map((p) => p.i)).toEqual([toIndex(15, 3, 19), toIndex(3, 15, 19), PASS]);
    expect([l.game, l.black, l.white, l.cut]).toEqual(['go', '甲', '乙]丙', undefined]);
  });

  it('SGF：让子白先，摆子可以写成一块；不当成普通对局', () => {
    const l = ok(parseGame('(;GM[1]SZ[9]HA[2]AB[cc][gg];W[ec];B[ee])', g15));
    expect([l.base, l.plies.length, l.plies[2].c, isPlain(l)]).toEqual([2, 4, WHITE, false]);
    expect(ok(parseGame('(;SZ[9]AB[aa:cb]AW[dd])', g15)).base).toBe(7);
  });

  it('SGF：初始局面按哪种次序摆都一颗不少；没有气的棋不收', () => {
    const l = ok(parseGame('(;SZ[9]AW[aa][ab]AB[ba][bb])', g15));
    expect(goStates(l.plies, 9).at(-1)!.board.filter(Boolean)).toHaveLength(4);
    expect(ok(parseGame('(;SZ[9]AW[aa][ab]AB[ba][bb][ac])', g15)).cut).toBeDefined();
  });

  it('SGF：五子棋按棋种或 15 路认；大小不支持、空谱、别的棋都说清楚', () => {
    expect(ok(parseGame('(;GM[4]SZ[15];B[hh];W[ih])', go9)).game).toBe('gomoku');
    expect(ok(parseGame('(;SZ[15:15];B[hh])', go9)).game).toBe('gomoku');
    expect(parseGame('(;GM[1]SZ[7];B[aa])', go9)).toBe('size');
    expect(parseGame('(;GM[4]SZ[19];B[aa])', go9)).toBe('size');
    expect(parseGame('(;GM[1]SZ[19]PB[a])', go9)).toBe('empty');
    expect(parseGame('(;GM[2]SZ[8];B[aa])', go9)).toBe('unknown');
  });

  it('SGF：中间有不合法的一手，先导入前面的', () => {
    const l = ok(parseGame('(;SZ[9];B[aa];W[bb];B[bb];W[cc])', go9));
    expect([l.plies.length, l.cut]).toEqual([2, 2]);
  });

  it('五子棋连五以后的不要', () => {
    const l = ok(parseGame('(;GM[4]SZ[15];B[aa];W[ab];B[ba];W[bb];B[ca];W[cb];B[da];W[db];B[ea];W[eb])', g15));
    expect([l.plies.length, l.cut]).toEqual([9, undefined]);
  });

  it('坐标串：和棋盘上写的一致；普通的话不算', () => {
    const want = [toIndex(7, 7), toIndex(8, 6), toIndex(14, 0)];
    expect(ok(parseGame(want.map((i, k) => `${k + 1}. ${coordName(i)}`).join(' '), g15)).plies.map((p) => p.i)).toEqual(want);
    expect(ok(parseGame('h8 i9 o15', g15)).plies.map((p) => p.i)).toEqual(want);
    expect(ok(parseGame('黑E5，白D4', go9)).plies.map((p) => p.c)).toEqual([BLACK, WHITE]);
    for (const x of ['', '你好', '我在 A4 纸上写了 B5', 'https://example.com/g/abc', '(;', '((((', '['.repeat(50)]) expect(typeof parseGame(x, g15)).toBe('string');
  });

  it('GBK 编码的老棋谱也读得出名字', () => {
    expect(decodeText(Uint8Array.from([0xbc, 0xd7]).buffer)).toBe('甲');
    expect(decodeText(new TextEncoder().encode('乙').buffer as ArrayBuffer)).toBe('乙');
  });
});
