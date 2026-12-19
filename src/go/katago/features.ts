// KataGo 神经网络的输入（V7 特征：22 个平面 + 19 个全局值），照 KataGo 源码 cpp/neuralnet/nninputs.cpp 的 fillRowV7。
// 规则按"中国规则 + 简单劫"给网络：数子、不能自杀、不收子税。
//
// 平面（都以轮到下的一方 pla 为准，opp 是对方）：
//  0 盘上  1 pla 的子  2 opp 的子  3/4/5 所在块只有 1/2/3 口气  6 打劫不能下的点
//  9–13 最近 5 手的位置（9 是对方刚下的一手）  14 会被征吃的子  15/16 上一手、上两手之前会被征吃的子
//  17 对方能被征吃的 2 气块：征吃要下的点  18/19 数子时算 pla / opp 的点（活子、确定的地、只被一方围住的空）
// 全局：0–4 最近 5 手是不是停一手  5 贴子/20（pla 的视角）  14 现在停一手是否终局  18 贴子奇偶的三角波

import { cloneGo, groupAt, neighbors, playGo, whyIllegal, PASS, type GoState } from '../rules.ts';

export const NUM_SPATIAL = 22;
export const NUM_GLOBAL = 19;

/** 每个点所在块的气数（空点是 0） */
export function libertyMap(s: GoState): Uint16Array {
  const n = s.size * s.size;
  const out = new Uint16Array(n);
  const done = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!s.board[i] || done[i]) continue;
    const g = groupAt(s.board, s.size, i);
    for (const p of g.stones) {
      out[p] = g.libs.length;
      done[p] = 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------- 征子

const LADDER_BUDGET = 25000;

/** 把棋盘设成轮到 c 下（征子搜索里双方不一定交替） */
function asToMove(s: GoState, c: 1 | 2): GoState {
  if (s.toMove === c) return s;
  return { ...s, toMove: c, ko: -1 };
}

function legalFor(s: GoState, idx: number, c: 1 | 2): boolean {
  const t = s.toMove === c ? s : { ...s, toMove: c };
  return whyIllegal(t, idx) === null;
}

/**
 * loc 所在的块会不会被征吃。defenderFirst：先轮到防守方（这时块只能有 1 口气）。
 * 和 KataGo 的 searchIsLadderCaptured 一样：进攻方只紧气，防守方只长气或提掉贴着它的、只剩一口气的子；
 * 防守方遇到劫就算逃掉；算的步数超过预算当作征不到。
 */
export function ladderCaptured(s0: GoState, loc: number, defenderFirst: boolean): boolean {
  const def = s0.board[loc] as 1 | 2;
  if (!def) return false;
  const atk = (3 - def) as 1 | 2;
  const libs0 = groupAt(s0.board, s0.size, loc).libs.length;
  if (libs0 > 2 || (defenderFirst && libs0 > 1)) return false;
  let nodes = 0;
  const nb = neighbors(s0.size);

  const search = (s: GoState, defenderTurn: boolean, depth: number): boolean | null => {
    if (nodes >= LADDER_BUDGET) return null;
    if (depth > s.size * s.size * 1.5) return false;
    const g = groupAt(s.board, s.size, loc);
    const libs = g.libs.length;
    if (!defenderTurn) {
      if (libs <= 1) return true;
      if (libs >= 3) return false;
      for (const m of g.libs) {
        if (!legalFor(s, m, atk)) continue;
        const u = cloneGo(asToMove(s, atk));
        playGo(u, m);
        nodes++;
        const r = search(u, true, depth + 1);
        if (r === null) return null;
        if (r) return true;
      }
      return false;
    }
    if (libs >= 2) return false;
    if (s.ko !== -1) return false;
    // 防守方：提掉贴着的、只剩一口气的对方子，或者长出去
    const moves: number[] = [];
    const seenHead = new Set<number>();
    for (const p of g.stones)
      for (const q of nb[p]) {
        if (s.board[q] !== atk || seenHead.has(q)) continue;
        const og = groupAt(s.board, s.size, q);
        for (const x of og.stones) seenHead.add(x);
        if (og.libs.length === 1 && !moves.includes(og.libs[0])) moves.push(og.libs[0]);
      }
    for (const l of g.libs) if (!moves.includes(l)) moves.push(l);
    for (const m of moves) {
      if (!legalFor(s, m, def)) continue;
      const u = cloneGo(asToMove(s, def));
      playGo(u, m);
      nodes++;
      const r = search(u, false, depth + 1);
      if (r === null) return null;
      if (!r) return false;
    }
    return true;
  };

  // 先轮到防守方时假设劫都对防守方有利：根上清掉劫
  const start = defenderFirst ? { ...asToMove(s0, def), ko: -1 } : s0;
  const r = search(start, defenderFirst, 0);
  return r === true;
}

/** 2 口气的块：进攻方先紧哪口气能征吃它（可能两口都行，也可能都不行） */
export function ladderWorkingMoves(s: GoState, loc: number): number[] {
  const def = s.board[loc] as 1 | 2;
  const atk = (3 - def) as 1 | 2;
  const g = groupAt(s.board, s.size, loc);
  if (g.libs.length !== 2) return [];
  const out: number[] = [];
  for (const m of g.libs) {
    if (!legalFor(s, m, atk)) continue;
    const u = cloneGo(asToMove(s, atk));
    playGo(u, m);
    if (ladderCaptured(u, loc, true)) out.push(m);
  }
  return out;
}

/** 盘上每个 1、2 口气的块征不征得到：f(子, 征吃要下的点) */
function iterLadders(s: GoState, f: (stone: number, working: number[]) => void): void {
  const n = s.size * s.size;
  const done = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!s.board[i] || done[i]) continue;
    const g = groupAt(s.board, s.size, i);
    for (const p of g.stones) done[p] = 1;
    const libs = g.libs.length;
    if (libs !== 1 && libs !== 2) continue;
    let working: number[] | null = null;
    if (libs === 1) working = ladderCaptured(s, i, true) ? [] : null;
    else {
      const w = ladderWorkingMoves(s, i);
      working = w.length ? w : null;
    }
    if (working) for (const p of g.stones) f(p, working);
  }
}

// ---------------------------------------------------------------- 活棋和地（Benson 算法）

/**
 * KataGo 的 calculateArea(nonPassAliveStones, safeBigTerritories, unsafeBigTerritories 都开，不允许自杀)：
 * 先用 Benson 算法找出"一直不应也活"的块和它们围住的地，再把只被一方围住的空地算给那一方，最后其余的子算子的颜色。
 */
export function calculateArea(s: GoState): Uint8Array {
  const n = s.size * s.size;
  const result = new Uint8Array(n);
  forPla(s, 1, result);
  forPla(s, 2, result);
  for (let i = 0; i < n; i++) if (!result[i]) result[i] = s.board[i];
  return result;
}

function forPla(s: GoState, pla: 1 | 2, result: Uint8Array): void {
  const { board, size } = s;
  const n = size * size;
  const opp = 3 - pla;
  const nb = neighbors(size);

  // 自己的块：每颗子属于哪块
  const headOf = new Int32Array(n).fill(-1);
  const heads: number[] = [];
  const chainStones: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (board[i] !== pla || headOf[i] >= 0) continue;
    const g = groupAt(board, size, i);
    const h = heads.length;
    heads.push(i);
    chainStones.push(g.stones);
    for (const p of g.stones) headOf[p] = h;
  }
  const atLeastOnePla = heads.length > 0;
  const adjHeads = (p: number): number[] => {
    const out: number[] = [];
    for (const q of nb[p]) if (board[q] === pla && !out.includes(headOf[q])) out.push(headOf[q]);
    return out;
  };

  // 区域：从空点出发、连着空点和对方子的最大连通块
  const regionOf = new Int32Array(n).fill(-1);
  const regions: { locs: number[]; vital: number[]; internal: number; containsOpp: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    if (regionOf[i] >= 0 || board[i] !== 0) continue;
    const r = regions.length;
    let vital = adjHeads(i);
    let internal = 0;
    let containsOpp = false;
    const locs: number[] = [];
    const queue = [i];
    regionOf[i] = r;
    for (let qi = 0; qi < queue.length; qi++) {
      const p = queue[qi];
      // 只看空点：这个区域对哪几块是"要害"（区域里每个空点都挨着那块）
      if (vital.length && board[p] === 0) {
        const here = adjHeads(p);
        vital = vital.filter((h) => here.includes(h));
      }
      if (internal < 2 && !nb[p].some((q) => board[q] === pla)) internal++;
      if (board[p] === opp) containsOpp = true;
      locs.push(p);
      for (const q of nb[p]) {
        if ((board[q] === 0 || board[q] === opp) && regionOf[q] < 0) {
          regionOf[q] = r;
          queue.push(q);
        }
      }
    }
    regions.push({ locs, vital, internal, containsOpp });
  }

  const vitalCount = new Int32Array(heads.length);
  for (const r of regions) for (const h of r.vital) vitalCount[h]++;
  const killed = new Uint8Array(heads.length);
  const borders = new Uint8Array(regions.length);
  for (;;) {
    let any = false;
    for (let h = 0; h < heads.length; h++) {
      if (killed[h] || vitalCount[h] >= 2) continue;
      killed[h] = 1;
      any = true;
      for (const p of chainStones[h])
        for (const q of nb[p]) {
          const r = regionOf[q];
          if (r >= 0 && !borders[r] && (board[q] === 0 || board[q] === opp)) {
            borders[r] = 1;
            for (const v of regions[r].vital) vitalCount[v]--;
          }
        }
    }
    if (!any) break;
  }

  for (let h = 0; h < heads.length; h++) if (!killed[h]) for (const p of chainStones[h]) result[p] = pla;
  regions.forEach((r, k) => {
    const mark = (r.internal <= 1 && !borders[k] && atLeastOnePla) || (!r.containsOpp && !borders[k] && atLeastOnePla);
    if (mark) for (const p of r.locs) result[p] = pla;
    else if (!r.containsOpp && atLeastOnePla) for (const p of r.locs) if (!result[p]) result[p] = pla;
  });
}

// ---------------------------------------------------------------- 输入

export interface NNInput {
  spatial: Float32Array;
  global: Float32Array;
}

/**
 * states[k] 是下完 moves[0..k) 之后的局面（states.length === moves.length + 1），编码最后一个局面。
 * 只用到最后 3 个局面和最后 5 手。
 */
export function encode(states: readonly GoState[], moves: readonly number[], komi: number): NNInput {
  const s = states[states.length - 1];
  const size = s.size;
  const area = size * size;
  const spatial = new Float32Array(NUM_SPATIAL * area);
  const global = new Float32Array(NUM_GLOBAL);
  const set = (f: number, p: number) => (spatial[f * area + p] = 1);
  const pla = s.toMove;
  const opp = 3 - pla;

  const libs = libertyMap(s);
  for (let p = 0; p < area; p++) {
    set(0, p);
    const c = s.board[p];
    if (c === pla) set(1, p);
    else if (c === opp) set(2, p);
    if (c) {
      if (libs[p] === 1) set(3, p);
      else if (libs[p] === 2) set(4, p);
      else if (libs[p] === 3) set(5, p);
    }
  }
  if (s.ko >= 0) set(6, s.ko);

  const own = calculateArea(s);
  for (let p = 0; p < area; p++) {
    if (own[p] === pla) set(18, p);
    else if (own[p] === opp) set(19, p);
  }

  // 最近 5 手：倒数第 1 手是对方下的
  let included = 0;
  for (let k = 0; k < 5 && k < moves.length; k++) {
    const m = moves[moves.length - 1 - k];
    included = k + 1;
    if (m === PASS) global[k] = 1;
    else set(9 + k, m);
  }

  iterLadders(s, (stone, working) => {
    set(14, stone);
    if (s.board[stone] === opp && libs[stone] > 1) for (const w of working) set(17, w);
  });
  const prev = included >= 1 ? states[states.length - 2] : s;
  iterLadders(prev, (stone) => set(15, stone));
  const prev2 = included >= 2 ? states[states.length - 3] : prev;
  iterLadders(prev2, (stone) => set(16, stone));

  const selfKomi = pla === 2 ? komi : -komi;
  global[5] = Math.max(-area - 20, Math.min(area + 20, selfKomi)) / 20;
  // 数子规则下，对方刚停了一手，再停就终局
  global[14] = moves.length > 0 && moves[moves.length - 1] === PASS ? 1 : 0;
  const even = area % 2 === 0;
  const floor = even ? Math.floor(selfKomi / 2) * 2 : Math.floor((selfKomi - 1) / 2) * 2 + 1;
  const d = Math.max(0, Math.min(2, selfKomi - floor));
  global[18] = d < 0.5 ? d : d < 1.5 ? 1 - d : d - 2;
  return { spatial, global };
}

// ---------------------------------------------------------------- 对称

/** 8 种对称：sym 0–7，返回"变换后的点 → 原来的点" */
export function symmetryMap(size: number, sym: number): Int32Array {
  const out = new Int32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let a = x;
      let b = y;
      if (sym & 4) [a, b] = [b, a];
      if (sym & 1) a = size - 1 - a;
      if (sym & 2) b = size - 1 - b;
      out[b * size + a] = y * size + x;
    }
  return out;
}

/** 把输入平面按对称变换 */
export function transformSpatial(spatial: Float32Array, size: number, map: Int32Array): Float32Array {
  const area = size * size;
  const out = new Float32Array(spatial.length);
  for (let f = 0; f < NUM_SPATIAL; f++) {
    const o = f * area;
    for (let t = 0; t < area; t++) out[o + t] = spatial[o + map[t]];
  }
  return out;
}
