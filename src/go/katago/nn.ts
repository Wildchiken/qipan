// 调用 KataGo 网络：编码局面 → 跑模型 → 落子概率、胜率、领先目数、每个点归谁。
// 跑模型的部分（onnxruntime）由调用方传进来，浏览器的 worker 和 node 里的测试都能用。

import { isLegal, PASS, type GoState } from '../rules.ts';
import { encode, NUM_GLOBAL, NUM_SPATIAL, symmetryMap, transformSpatial } from './features.ts';

export interface RawOut {
  policy: Float32Array;
  value: Float32Array;
  score: Float32Array;
  ownership: Float32Array;
}

/** 跑一次模型：spatial [1,22,H,W]、global [1,19]、scale [2] */
export type RunModel = (spatial: Float32Array, global: Float32Array, scale: Float32Array, size: number) => Promise<RawOut>;

export interface NetEval {
  /** 每个点（最后一个是停一手）的落子概率，不能下的点是 0 */
  policy: Float32Array;
  /** 轮到下的一方：赢的概率 − 输的概率，−1…1 */
  value: number;
  winProb: number;
  /** 轮到下的一方领先几子（含贴子） */
  lead: number;
  /** 每个点归轮到下的一方的程度，−1…1 */
  ownership: Float32Array;
}

export class Net {
  private readonly maps = new Map<string, Int32Array>();
  /** 跑过几次模型（调试、测速用） */
  evals = 0;

  private readonly run: RunModel;
  private readonly komi: number;
  private readonly random: () => number;

  constructor(run: RunModel, komi: number, random: () => number = Math.random) {
    this.run = run;
    this.komi = komi;
    this.random = random;
  }

  private map(size: number, sym: number): Int32Array {
    const k = `${size}:${sym}`;
    let m = this.maps.get(k);
    if (!m) {
      m = symmetryMap(size, sym);
      this.maps.set(k, m);
    }
    return m;
  }

  /** states 是从开局到现在每一手之后的局面，moves 是各手 */
  async evaluate(states: readonly GoState[], moves: readonly number[]): Promise<NetEval> {
    const s = states[states.length - 1];
    const size = s.size;
    const area = size * size;
    const input = encode(states, moves, this.komi);
    // 随机选一种对称（旋转、翻转），减少网络对某个方向的偏好
    const sym = Math.floor(this.random() * 8);
    const map = this.map(size, sym);
    const spatial = sym ? transformSpatial(input.spatial, size, map) : input.spatial;
    const r = Math.sqrt(area) - 14;
    const out = await this.run(spatial, input.global, new Float32Array([r * 0.1, r * r * 0.01 - 0.1]), size);
    this.evals++;

    const logits = new Float32Array(area + 1).fill(-Infinity);
    for (let t = 0; t < area; t++) {
      const p = map[t];
      if (isLegal(s, p)) logits[p] = out.policy[t];
    }
    logits[area] = out.policy[area];
    let max = -Infinity;
    for (const v of logits) if (v > max) max = v;
    const policy = new Float32Array(area + 1);
    let sum = 0;
    for (let i = 0; i <= area; i++) {
      const e = logits[i] === -Infinity ? 0 : Math.exp(logits[i] - max);
      policy[i] = e;
      sum += e;
    }
    for (let i = 0; i <= area; i++) policy[i] /= sum;

    const [w, l, nr] = out.value;
    const m = Math.max(w, l, nr);
    const ew = Math.exp(w - m);
    const el = Math.exp(l - m);
    const en = Math.exp(nr - m);
    const tot = ew + el + en;
    const ownership = new Float32Array(area);
    for (let t = 0; t < area; t++) ownership[map[t]] = Math.tanh(out.ownership[t]);
    return { policy, value: (ew - el) / tot, winProb: ew / tot, lead: out.score[2] * 20, ownership };
  }
}

export const NUM_INPUTS = { spatial: NUM_SPATIAL, global: NUM_GLOBAL };
export { PASS };
