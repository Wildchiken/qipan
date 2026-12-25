// 深度分析（Rapfi）：真的把 wasm 和棋力数据载进来下几个局面。
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Rapfi, rateOf, readLine } from '../src/lab/rapfi/engine.ts';
import type { LabResult, Ply } from '../src/lab/state.ts';

const at = (s: string): Ply[] => s.split(' ').filter(Boolean).map((q) => ({ c: q[0] === 'b' ? 1 : 2, i: Number(q.slice(1).split(',')[1]) * 15 + Number(q.slice(1).split(',')[0]) }));
const xy = (x: number, y: number) => y * 15 + x;

describe('读它的话', () => {
  it('分、必胜、坐标', () => {
    expect(readLine('MESSAGE (2) 264 | 13-25 | J8 I8 G10')).toMatchObject({ k: 1, depth: 13, pick: { move: xy(9, 7) } });
    expect(readLine('MESSAGE Depth 26-2 | Eval +M3 | Time 0ms | F11')).toMatchObject({ k: 0, pick: { move: xy(5, 4), rate: 1 } });
    expect(readLine('MESSAGE Speed 50000 | Depth 26-2 | Eval +M3 | Node 50 | Time 0ms')).toBeNull();
    expect(rateOf('-M12')).toBe(0);
    expect(rateOf('0')).toBe(0.5);
  });
});

describe('真的算', () => {
  let ai: Rapfi;
  beforeAll(async () => {
    const f = (p: string) => new Uint8Array(readFileSync(p));
    ai = await Rapfi.load({ wasm: f('src/lab/rapfi/rapfi.wasm').buffer, base: f('public/models/rapfi-base.bin'), free: f('public/models/rapfi-free.bin') });
  }, 20_000);

  it('自己有四就连五', () => {
    expect(ai.think(at('b3,7 w1,1 b4,7 w2,2 b5,7 w9,9 b6,7 w12,3'), 1, 200).picks[0]).toMatchObject({ rate: 1 });
  });
  it('对方冲四只有一处能挡', () => {
    expect(ai.think(at('b3,2 w2,2 b4,2 w1,11 b5,2 w9,9 b6,2'), 2, 200).picks[0].move).toBe(xy(7, 2));
  });
  it('空盘下天元，给三个不同的空点', () => {
    expect(ai.think([], 1, 200).picks[0].move).toBe(xy(7, 7));
    const p = at('b7,7 w8,8 b7,8 w7,6');
    const { picks } = ai.think(p, 1, 300);
    expect(new Set(picks.map((x) => x.move)).size).toBe(3);
    expect(picks.every((x) => !p.some((y) => y.i === x.move))).toBe(true);
  });
  it('只摆了一种颜色：轮到谁就替谁算', () => {
    const p = at('b7,7 b8,8 b3,3');
    expect(ai.black(p, 1, 200)).toBeGreaterThan(0.9);
    expect(ai.black(p, 2, 200)).toBeGreaterThan(0.6);
  });
  it('边算边报，换了局面就停', async () => {
    const got: LabResult[] = [];
    await ai.lab(at('b7,7 w8,8'), 1, (r) => got.push(r), async () => got.length < 1);
    expect(got).toHaveLength(1);
    expect(got[0].done).toBe(false);
  });
});
