import { describe, expect, it } from 'vitest';
import { block, bowl, clink, lift, room, stone, string } from '../src/sound/voices.ts';

const R = 48000;
const top = (w: Float32Array) => w.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
/** 某个频率有多强 */
const at = (w: Float32Array, rate: number, f: number) => {
  let a = 0;
  let b = 0;
  for (let i = 0; i < w.length; i++) {
    a += w[i] * Math.cos((2 * Math.PI * f * i) / rate);
    b += w[i] * Math.sin((2 * Math.PI * f * i) / rate);
  }
  return Math.hypot(a, b);
};
/** 高低音的比例：过零越多越亮 */
const bright = (w: Float32Array) => {
  let n = 0;
  for (let i = 1; i < 1500; i++) if (w[i] > 0 !== w[i - 1] > 0) n++;
  return n;
};

describe('声音', () => {
  it('不爆音、没有坏值，收尾是静的', () => {
    const all = [...[0, 1, 2, 3, 4].flatMap((k) => [stone(R, true, k), stone(R, false, k)]), clink(R, 1), bowl(R, 1), lift(R), block(R, true), string(24000, 87.31, false), string(24000, 349.23, true)];
    for (const w of all) {
      expect(w.every(Number.isFinite)).toBe(true);
      expect(top(w)).toBeLessThanOrEqual(0.81);
      expect(top(w)).toBeGreaterThan(0.45);
      expect(Math.abs(w[w.length - 1])).toBeLessThan(1e-4);
    }
    expect(room(R, 0).every(Number.isFinite)).toBe(true);
  });

  it('落子声一碰就响，每种碰法不同，同一种每次一样', () => {
    for (const black of [true, false]) {
      const w = stone(R, black, 0);
      expect(w.findIndex((v) => Math.abs(v) > 0.4) / R).toBeLessThan(0.004);
      expect(stone(R, black, 0)).toEqual(w);
      expect(stone(R, black, 1)).not.toEqual(w);
    }
  });

  it('白子比黑子亮', () => {
    const sum = (black: boolean) => [0, 1, 2, 3, 4].reduce((n, k) => n + bright(stone(R, black, k)), 0);
    expect(sum(false)).toBeGreaterThan(sum(true));
  });

  it('琴弦音准：偏一个半音就明显弱', () => {
    for (const f of [87.31, 130.81, 261.63]) {
      const w = string(24000, f, false);
      expect(at(w, 24000, f)).toBeGreaterThan(at(w, 24000, f * 1.0595) * 5);
    }
  });
});
