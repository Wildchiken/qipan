// 完整围棋电脑的几档：入门、普通只凭网络的第一感（按概率抽，越低档越随意），进阶、高手再往下算。
// 也负责终局时估计死子。

import { BLACK, type Color } from '../../game/rules.ts';
import { PASS, cloneGo, playGo, newGo, type GoState } from '../rules.ts';
import type { Net, NetEval } from './nn.ts';
import { Search, samplePolicy } from './search.ts';

export type FullLevel = 1 | 2 | 3 | 4;
export const FULL_LEVELS: readonly FullLevel[] = [1, 2, 3, 4];
export const isFullLevel = (v: unknown): v is FullLevel => v === 1 || v === 2 || v === 3 || v === 4;

const LEVELS: Record<FullLevel, { kind: 'sample'; temperature: number; minProb: number } | { kind: 'search'; visits: number; timeMs: number }> = {
  1: { kind: 'sample', temperature: 1.6, minProb: 0.004 },
  2: { kind: 'sample', temperature: 0.8, minProb: 0.03 },
  3: { kind: 'search', visits: 40, timeMs: 1500 },
  4: { kind: 'search', visits: 400, timeMs: 3500 },
};

/** 从开局摆出每一手之后的局面 */
export function statesOf(moves: readonly number[], size: number): GoState[] {
  const out = [newGo(size)];
  for (const m of moves) {
    const u = cloneGo(out[out.length - 1]);
    playGo(u, m);
    out.push(u);
  }
  return out;
}

export interface Move {
  move: number;
  /** 电脑这一方的胜率（只有往下算的档有） */
  winProb?: number;
  /** 电脑认输 */
  resign?: boolean;
}

export async function chooseMove(net: Net, moves: readonly number[], size: number, level: FullLevel, random: () => number, cancelled?: () => boolean): Promise<Move> {
  const states = statesOf(moves, size);
  const area = size * size;
  // 下得太久了（打劫打不完之类）：停一手收场
  if (moves.length >= area * 3) return { move: PASS };
  const L = LEVELS[level];
  const opponentPassed = moves.length > 0 && moves[moves.length - 1] === PASS;
  if (L.kind === 'sample') {
    const ev = await net.evaluate(states.slice(-3), moves.slice(-5));
    // 对方停了一手：自己按网络估计已经赢了，或者网络也觉得没什么可下了，就跟着停，收场
    if (opponentPassed && (ev.lead > 0.5 || ev.policy[area] >= 0.15)) return { move: PASS };
    let m = samplePolicy(ev, size, L.temperature, L.minProb, random);
    // 弱档也不要随手停一手：网络不太想停就接着下
    if (m === PASS && ev.policy[area] < 0.5 && !opponentPassed) m = bestNonPass(ev, area);
    return { move: m };
  }
  const c = await new Search(net).choose(states, moves, { visits: L.visits, timeMs: L.timeMs, cancelled });
  // 输定了（胜率很低、落后很多）就认输，不拖时间
  if (moves.length > area / 2 && c.winProb < 0.03 && c.root.lead < -Math.max(10, area * 0.12)) return { move: PASS, winProb: c.winProb, resign: true };
  if (opponentPassed && (c.root.lead > 0.5 || c.root.policy[area] >= 0.15)) return { move: PASS, winProb: c.winProb };
  return { move: c.move, winProb: c.winProb };
}

function bestNonPass(ev: NetEval, area: number): number {
  let best = -1;
  for (let i = 0; i < area; i++) if (ev.policy[i] > 0 && (best < 0 || ev.policy[i] > ev.policy[best])) best = i;
  return best < 0 ? PASS : best;
}

export interface Estimate {
  /** 每个点归黑的程度：1 黑、−1 白 */
  black: Float32Array;
  /** 估计的死子 */
  dead: number[];
  /** 黑领先几子（含贴子） */
  blackLead: number;
}

/** 估计每个点归谁、哪些子是死子：两种对称各看一次取平均 */
export async function estimate(net: Net, moves: readonly number[], size: number): Promise<Estimate> {
  const states = statesOf(moves, size);
  const s = states[states.length - 1];
  const area = size * size;
  const sign = s.toMove === BLACK ? 1 : -1;
  const black = new Float32Array(area);
  let lead = 0;
  const N = 2;
  for (let k = 0; k < N; k++) {
    const ev = await net.evaluate(states.slice(-3), moves.slice(-5));
    for (let i = 0; i < area; i++) black[i] += (sign * ev.ownership[i]) / N;
    lead += (sign * ev.lead) / N;
  }
  const dead: number[] = [];
  for (let i = 0; i < area; i++) {
    const c = s.board[i] as 0 | Color;
    if (!c) continue;
    const mine = c === BLACK ? black[i] : -black[i];
    if (mine < -0.3) dead.push(i);
  }
  return { black, dead, blackLead: lead };
}


// ---------- 复盘分析 ----------

/** 第 k 手之后（k=0 是空盘）的局面：黑胜率、黑领先目数、轮到的一方电脑首选哪一手 */
export interface GoStep {
  k: number;
  black: number;
  blackLead: number;
  /** 首选点；停一手是 PASS */
  best: number;
  /** 首选点的概率（太明显的好棋不算"好棋"） */
  bestP: number;
}

/** 估一个局面：两种对称各看一次取平均，胜率更稳 */
export async function analyzeStep(net: Net, states: readonly GoState[], moves: readonly number[], k: number): Promise<GoStep> {
  const s = states[k];
  const area = s.size * s.size;
  const sign = s.toMove === BLACK ? 1 : -1;
  const N = 2;
  let win = 0;
  let lead = 0;
  const pol = new Float32Array(area + 1);
  for (let j = 0; j < N; j++) {
    const ev = await net.evaluate(states.slice(Math.max(0, k - 2), k + 1), moves.slice(Math.max(0, k - 5), k));
    win += ev.winProb / N;
    lead += ev.lead / N;
    for (let i = 0; i <= area; i++) pol[i] += ev.policy[i] / N;
  }
  let best = 0;
  for (let i = 1; i <= area; i++) if (pol[i] > pol[best]) best = i;
  return {
    k,
    black: sign > 0 ? win : 1 - win,
    blackLead: sign * lead,
    best: best === area ? PASS : best,
    bestP: pol[best],
  };
}
