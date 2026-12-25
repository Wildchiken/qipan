// 吃子围棋的电脑：看气、征子、简单的搜索。
//   入门：能吃就吃、被打吃会逃，其余随便下，偶尔犯错；
//   普通：有子被叫吃时看对方怎么应（两层），会算征子；平时多半随手下；
//   进阶：六层搜索（限时 1.5 秒），候选点集中在气紧的块周围；平时也会随手下，只是少一些。

import { type Color } from '../game/rules.ts';
import { allGroups, cloneGo, groupAt, isLegal, legalPoints, neighbors, playGo, type GoState } from './rules.ts';

export type GoLevel = 1 | 2 | 3;
export const GO_LEVELS: readonly GoLevel[] = [1, 2, 3];

export function isGoLevel(v: unknown): v is GoLevel {
  return v === 1 || v === 2 || v === 3;
}

const WIN = 1_000_000;

/** 从 p 的角度看局面（轮到 s.toMove 下） */
function evaluate(s: GoState, p: Color, target: number): number {
  const o = (3 - p) as Color;
  if (s.captures[p] >= target) return WIN;
  if (s.captures[o] >= target) return -WIN;
  let score = (s.captures[p] - s.captures[o]) * 1000;
  for (const g of allGroups(s.board, s.size)) {
    const mine = g.color === p;
    const n = g.stones.length;
    const libs = g.libs.length;
    let v = 0;
    if (libs === 1) {
      // 轮到对方下就要被提了；轮到自己下还能救（不一定救得了）
      const toMoveIsOwner = s.toMove === g.color;
      v = toMoveIsOwner ? -120 * n : -900 * n;
    } else if (libs === 2) v = -60 * n;
    else if (libs === 3) v = -12 * n;
    else v = 4 * Math.min(libs, 8);
    score += mine ? v : -v;
  }
  return score;
}

/** 征子：块 idx（只剩一口气，轮到它的主人下）跑得掉吗 */
export function ladderEscapes(s: GoState, idx: number, depth = 0, budget = { n: 400 }): boolean {
  // 每一步追的一方有两种叫吃，层数一深会成倍增长：限定总步数，算不清就当跑得掉
  if (depth > 20 || --budget.n < 0) return true;
  const g = groupAt(s.board, s.size, idx);
  if (g.libs.length >= 2) return true;
  const owner = s.board[idx] as Color;
  if (s.toMove !== owner) return false;
  // 先看能不能提掉贴着的、只剩一口气的对方子来解围
  for (const p of g.stones)
    for (const q of neighbors(s.size)[p]) {
      if (s.board[q] && s.board[q] !== owner && groupAt(s.board, s.size, q).libs.length === 1) return true;
    }
  const run = g.libs[0];
  if (!isLegal(s, run)) return false;
  const t = cloneGo(s);
  playGo(t, run);
  const after = groupAt(t.board, t.size, idx);
  if (after.libs.length >= 3) return true;
  if (after.libs.length <= 1) return false;
  // 两口气：对方从两边叫吃，只要有一边能征死就跑不掉
  for (const a of after.libs) {
    if (!isLegal(t, a)) continue;
    const u = cloneGo(t);
    playGo(u, a);
    if (u.board[idx] && groupAt(u.board, u.size, idx).libs.length === 1 && !ladderEscapes(u, idx, depth + 1, budget)) return false;
  }
  return true;
}

/** 候选点：气紧的块的气、它们旁边，以及靠近已有棋子的点 */
function candidates(s: GoState, width: number): number[] {
  const legal = legalPoints(s);
  if (!legal.length) return [];
  const n = s.size;
  const stones = s.board.some((v) => v);
  if (!stones) {
    const c = Math.floor(n / 2);
    const opening = [c * n + c, (c - 1) * n + c + 1, (c + 1) * n + c - 1, (c - 1) * n + c - 1].filter((i) => isLegal(s, i));
    return opening.slice(0, width);
  }
  const score = new Map<number, number>();
  const bump = (i: number, v: number) => score.set(i, (score.get(i) ?? 0) + v);
  const me = s.toMove;
  for (const g of allGroups(s.board, n)) {
    const urgent = g.libs.length <= 3 ? (4 - g.libs.length) * 10 * g.stones.length : 0;
    for (const l of g.libs) {
      bump(l, urgent + 2);
      if (g.color !== me && g.libs.length === 1) bump(l, 5000 * g.stones.length);
      if (g.color === me && g.libs.length === 1) bump(l, 2000 * g.stones.length);
    }
  }
  const nb = neighbors(n);
  for (const i of legal) {
    if (score.has(i)) continue;
    let near = 0;
    for (const q of nb[i]) if (s.board[q]) near++;
    if (near) bump(i, near);
    else {
      // 隔一格有子
      const x = i % n, y = Math.floor(i / n);
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < n && yy < n && s.board[yy * n + xx]) near = 1;
        }
      if (near) bump(i, 0.5);
    }
  }
  return [...score.entries()]
    .filter(([i]) => isLegal(s, i))
    .sort((a, b) => b[1] - a[1])
    .slice(0, width)
    .map(([i]) => i);
}

/** 自己下完这一手以后，有没有一块被叫吃而且征子跑不掉 */
function selfAtariLoss(t: GoState, me: Color): number {
  let lost = 0;
  for (const g of allGroups(t.board, t.size)) {
    if (g.color !== me || g.libs.length !== 1) continue;
    lost += g.stones.length;
  }
  return lost;
}

interface SearchCtx {
  p: Color;
  target: number;
  deadline: number;
  width: number;
  nodes: number;
}

function negamax(s: GoState, depth: number, alpha: number, beta: number, ctx: SearchCtx): number {
  ctx.nodes++;
  const me = s.toMove;
  const sign = me === ctx.p ? 1 : -1;
  const v = evaluate(s, ctx.p, ctx.target) * sign;
  if (Math.abs(v) >= WIN || depth === 0 || performance.now() > ctx.deadline) return v;
  const moves = candidates(s, ctx.width);
  if (!moves.length) return v;
  let best = -Infinity;
  for (const m of moves) {
    const t = cloneGo(s);
    playGo(t, m);
    const score = -negamax(t, depth - 1, -beta, -alpha, ctx);
    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

/** 普通和进阶共用：逐层加深（只取完整算完的一层），再按征子修正 */
function searchMove(s: GoState, target: number, maxDepth: number, width: number, timeMs: number, rng: () => number): number {
  const p = s.toMove;
  const ctx: SearchCtx = { p, target, deadline: performance.now() + timeMs, width, nodes: 0 };
  const moves = candidates(s, width + 4);
  if (!moves.length) return -1;
  // 征子修正和一点随机，只算一次
  const bonus = new Map<number, number>();
  for (const m of moves) {
    const t = cloneGo(s);
    playGo(t, m);
    let b = rng() * 3;
    for (const g of allGroups(t.board, t.size)) {
      if (g.libs.length !== 1) continue;
      if (g.color !== p && !ladderEscapes(t, g.stones[0])) b += 700 * g.stones.length;
      if (g.color === p) b -= 800 * g.stones.length;
    }
    bonus.set(m, b);
  }
  let best = moves[0];
  for (let depth = 2; depth <= maxDepth; depth += 2) {
    let layerBest = -1;
    let layerScore = -Infinity;
    let done = true;
    for (const m of moves) {
      const t = cloneGo(s);
      playGo(t, m);
      let score = -negamax(t, depth - 1, -Infinity, Infinity, ctx);
      if (performance.now() > ctx.deadline && depth > 2) {
        done = false;
        break;
      }
      if (Math.abs(score) < WIN) score += bonus.get(m) ?? 0;
      if (score > layerScore) {
        layerScore = score;
        layerBest = m;
      }
    }
    if (!done) break;
    best = layerBest;
    if (Math.abs(layerScore) >= WIN) break;
  }
  return best;
}

/** 入门：能吃就吃，被叫吃会逃，别的地方随手下 */
function easyMove(s: GoState, target: number, rng: () => number): number {
  const legal = legalPoints(s);
  if (!legal.length) return -1;
  const me = s.toMove;
  let bestCap = -1;
  let capN = 0;
  for (const m of legal) {
    const t = cloneGo(s);
    const n = playGo(t, m).length;
    if (n > capN) {
      capN = n;
      bestCap = m;
    }
  }
  if (bestCap >= 0 && (rng() < 0.8 || s.captures[me] + capN >= target)) return bestCap;
  // 被叫吃：七成会逃
  if (rng() < 0.7) {
    for (const g of allGroups(s.board, s.size)) {
      if (g.color !== me || g.libs.length !== 1) continue;
      const run = g.libs[0];
      if (!isLegal(s, run)) continue;
      const t = cloneGo(s);
      playGo(t, run);
      if (groupAt(t.board, t.size, run).libs.length >= 2) return run;
    }
  }
  const near = candidates(s, 12);
  const pool = near.length ? near : legal;
  // 一半的时候避开自己送吃
  for (let k = 0; k < 6; k++) {
    const m = pool[Math.floor(rng() * pool.length)];
    const t = cloneGo(s);
    playGo(t, m);
    if (rng() < 0.5 || selfAtariLoss(t, me) === 0) return m;
  }
  return pool[Math.floor(rng() * pool.length)];
}

/** 有多大机会随手下一手 */
export const SLIP: Record<2 | 3, number> = { 2: 0.85, 3: 0.7 };

export function chooseGoMove(s: GoState, target: number, level: GoLevel, rng: () => number = Math.random): number {
  if (level === 1) return easyMove(s, target, rng);
  // 没有谁被叫吃时，有时随手下：不然每升一档都一下子难太多
  if (rng() < SLIP[level] && !allGroups(s.board, s.size).some((g) => g.libs.length === 1)) return easyMove(s, target, rng);
  if (level === 2) return searchMove(s, target, 2, 10, 400, rng);
  return searchMove(s, target, 6, 10, 1500, rng);
}
