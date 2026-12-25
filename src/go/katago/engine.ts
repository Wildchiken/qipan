// 围棋电脑的几档：前四档凭网络的第一感（按概率抽），越低档掺的新手下法越多；大师往下算几步，宗师算得深。
// 也负责终局时估计死子。

import { BLACK, type Color } from '../../game/rules.ts';
import { PASS, cloneGo, neighbors, playGo, newGo, type GoState } from '../rules.ts';
import { chooseGoMove } from '../ai.ts';
import type { Net, NetEval } from './nn.ts';
import { Search, samplePolicy, type Candidate } from './search.ts';
import { goHistory, type LabResult, type Ply } from '../../lab/state.ts';

export type FullLevel = 1 | 2 | 3 | 4 | 5 | 6;
export const FULL_LEVELS: readonly FullLevel[] = [1, 2, 3, 4, 5, 6];
export const isFullLevel = (v: unknown): v is FullLevel => FULL_LEVELS.includes(v as FullLevel);
/** "提示"不用给人挑的档，单独一个稳当又快的 */
export const HINT_LEVEL = 0;

/**
 * slip：有多大机会不看网络，像刚学会规则的人那样下（只看眼前的提子和逃跑）。
 * 网络的第一感就有业余高手的水平，不这样新手一盘也赢不了：
 * 会提子、会逃跑的模拟新手对第 1 档约五五开，往上每一档都明显更强。
 */
export const LEVELS: Record<FullLevel | typeof HINT_LEVEL, { kind: 'sample'; temperature: number; minProb: number; slip: number } | { kind: 'search'; visits: number; timeMs: number; slip?: number }> = {
  0: { kind: 'search', visits: 40, timeMs: 1500 },
  1: { kind: 'sample', temperature: 1.6, minProb: 0.004, slip: 0.93 },
  2: { kind: 'sample', temperature: 1.6, minProb: 0.004, slip: 0.6 },
  3: { kind: 'sample', temperature: 1.2, minProb: 0.01, slip: 0.35 },
  4: { kind: 'sample', temperature: 0.9, minProb: 0.015, slip: 0.07 },
  5: { kind: 'search', visits: 12, timeMs: 1500, slip: 0.15 },
  6: { kind: 'search', visits: 400, timeMs: 3500 },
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

export async function chooseMove(net: Net, moves: readonly number[], size: number, level: FullLevel | typeof HINT_LEVEL, random: () => number, cancelled?: () => boolean): Promise<Move> {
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
    const easy = random() < L.slip ? careless(states[states.length - 1], ev, size, random) : -1;
    if (easy >= 0) return { move: easy };
    let m = samplePolicy(ev, size, L.temperature, L.minProb, random);
    // 弱档也不要随手停一手：网络不太想停就接着下
    if (m === PASS && ev.policy[area] < 0.5 && !opponentPassed) m = bestNonPass(ev, area);
    return { move: m };
  }
  const c = await new Search(net).choose(states, moves, { visits: L.visits, timeMs: L.timeMs, cancelled });
  const easy = L.slip && !opponentPassed && random() < L.slip ? careless(states[states.length - 1], c.root, size, random) : -1;
  if (easy >= 0) return { move: easy, winProb: c.winProb };
  // 输定了（胜率很低、落后很多）就认输，不拖时间
  if (moves.length > area / 2 && c.winProb < 0.03 && c.root.lead < -Math.max(10, area * 0.12)) return { move: PASS, winProb: c.winProb, resign: true };
  if (opponentPassed && (c.root.lead > 0.5 || c.root.policy[area] >= 0.15)) return { move: PASS, winProb: c.winProb };
  return { move: c.move, winProb: c.winProb };
}

/** 走神的一手：像刚学会规则的人那样，只看眼前的提子和逃跑。收官以后不走神，自己的眼不填，免得把活棋下死；没有就是 −1 */
function careless(s: GoState, ev: NetEval, size: number, random: () => number): number {
  const area = size * size;
  if (ev.policy[area] >= 0.3) return -1;
  const m = chooseGoMove(s, area, 1, random);
  return m >= 0 && neighbors(size)[m].some((q) => s.board[q] !== s.toMove) ? m : -1;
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


// ---------- AI 分析（自由摆棋） ----------

/** 对任意局面往下算：先给网络的第一感，再边搜边更新 */
export async function analyzeLabGo(
  net: Net,
  plies: readonly Ply[],
  size: number,
  c: Color,
  onUpdate: (r: LabResult) => void,
  opt: { visits: number; timeMs: number; cancelled?: () => boolean; breathe?: () => Promise<void> },
): Promise<void> {
  const { states, moves } = goHistory(plies, size, c);
  const sign = c === BLACK ? 1 : -1;
  // 归属两种对称各看一次取平均，顺便当作第一眼的胜率
  const own = new Float32Array(size * size);
  let win = 0;
  let lead = 0;
  for (let k = 0; k < 2; k++) {
    const ev = await net.evaluate(states.slice(-3), moves.slice(-5));
    for (let i = 0; i < own.length; i++) own[i] += (sign * ev.ownership[i]) / 2;
    win += ev.winProb / 2;
    lead += ev.lead / 2;
  }
  const result = (top: Candidate[], done: boolean): LabResult => {
    const best = top[0];
    // 想得太少的几手，数字不可信，不拿出来
    const picks = top.filter((x) => x.visits >= Math.max(2, best.visits * 0.08)).slice(0, 3);
    const w = best ? best.winProb : win;
    return {
      black: sign > 0 ? w : 1 - w,
      blackLead: sign * (best ? best.lead : lead),
      picks: picks.map((x) => ({ move: x.move, rate: x.winProb, lead: x.lead })),
      own,
      done,
    };
  };
  if (opt.cancelled?.()) return;
  onUpdate(result([], false));
  const r = await new Search(net).choose(states, moves, { ...opt, everyMs: 350, onUpdate: (top) => onUpdate(result(top, false)) });
  if (!opt.cancelled?.()) onUpdate(result(r.top, true));
}
