// 吃子题的求解：进攻方能不能在 n 手之内（只算自己的手）提掉指定的那块棋。
// 只看和这块棋有关的点（它的气、气的气、贴着它的对方弱棋的气），所以很快；
// 题目生成和题目页判对错都用它。

import { type Color } from '../game/rules.ts';
import { cloneGo, groupAt, isLegal, neighbors, playGo, type GoState } from './rules.ts';

interface Ctx {
  nodes: number;
  limit: number;
  /** 严格复核：防守方试遍全盘所有能下的点（出题时用，很慢） */
  strict?: boolean;
}

/** 贴着块 g 的、颜色是 color 的各块（去重） */
function adjacentGroups(s: GoState, stones: readonly number[], color: number): { stones: number[]; libs: number[] }[] {
  const nb = neighbors(s.size);
  const seen = new Set<number>();
  const out: { stones: number[]; libs: number[] }[] = [];
  for (const p of stones)
    for (const q of nb[p]) {
      if (s.board[q] !== color || seen.has(q)) continue;
      const g = groupAt(s.board, s.size, q);
      for (const x of g.stones) seen.add(x);
      out.push(g);
    }
  return out;
}

function attackerMoves(s: GoState, t: number): number[] {
  const g = groupAt(s.board, s.size, t);
  const nb = neighbors(s.size);
  const set = new Set<number>(g.libs);
  // 气的气：枷（把它关起来）要下在外面一格
  for (const l of g.libs) for (const q of nb[l]) if (s.board[q] === 0) set.add(q);
  // 自己贴着它、快被吃的子：先救
  const me = s.toMove;
  for (const a of adjacentGroups(s, g.stones, me)) if (a.libs.length <= 2) for (const l of a.libs) set.add(l);
  return [...set].filter((m) => isLegal(s, m));
}

function defenderMoves(s: GoState, t: number, strict = false): number[] {
  if (strict) {
    const all: number[] = [];
    for (let i = 0; i < s.size * s.size; i++) if (isLegal(s, i)) all.push(i);
    return all;
  }
  const g = groupAt(s.board, s.size, t);
  const set = new Set<number>(g.libs);
  // 反过来吃或叫吃贴着它的进攻方的子
  const atk = 3 - s.toMove;
  for (const a of adjacentGroups(s, g.stones, atk)) if (a.libs.length <= 2) for (const l of a.libs) set.add(l);
  return [...set].filter((m) => isLegal(s, m));
}

function attack(s: GoState, t: number, n: number, ctx: Ctx): boolean {
  if (++ctx.nodes > ctx.limit || n <= 0) return false;
  const libs = groupAt(s.board, s.size, t).libs.length;
  if (libs > n) return false;
  for (const m of attackerMoves(s, t)) {
    const u = cloneGo(s);
    playGo(u, m);
    if (u.board[t] === 0) return true;
    if (n > 1 && !defend(u, t, n - 1, ctx)) return true;
  }
  return false;
}

function defend(s: GoState, t: number, n: number, ctx: Ctx): boolean {
  if (++ctx.nodes > ctx.limit) return true;
  const libs = groupAt(s.board, s.size, t).libs.length;
  if (libs >= 4) return true;
  const moves = defenderMoves(s, t, ctx.strict);
  for (const m of moves) {
    const u = cloneGo(s);
    playGo(u, m);
    if (!attack(u, t, n, ctx)) return true;
  }
  // 不应（下别处）也算一种应法：只在应不出棋时才用到——那就是被吃
  if (!moves.length) {
    return !attack({ ...cloneGo(s), toMove: (3 - s.toMove) as Color, ko: -1 }, t, n, ctx);
  }
  return false;
}

/** 轮到进攻方：n 手之内能吃掉 t 所在那块棋的所有第一手 */
export function captureFirstMoves(s: GoState, t: number, n: number, limit = 200_000): number[] {
  const out: number[] = [];
  for (const m of attackerMoves(s, t)) {
    const ctx = { nodes: 0, limit };
    const u = cloneGo(s);
    playGo(u, m);
    if (u.board[t] === 0 || (n > 1 && !defend(u, t, n - 1, ctx) && ctx.nodes <= limit)) out.push(m);
  }
  return out;
}

/** 严格复核：防守方试遍全盘，进攻方仍能在 n 手内用 first 这一手开始吃掉 t；算不完返回 false */
export function verifyStrict(s: GoState, t: number, n: number, first: number, limit = 3_000_000): boolean {
  const ctx: Ctx = { nodes: 0, limit, strict: true };
  const u = cloneGo(s);
  playGo(u, first);
  if (u.board[t] === 0) return true;
  return !defend(u, t, n - 1, ctx) && ctx.nodes <= limit;
}

/** 轮到防守方：不管它怎么应，进攻方都能在 n 手之内吃掉 t（算不完当吃不掉） */
export function defenderLoses(s: GoState, t: number, n: number, limit = 200_000): boolean {
  const ctx = { nodes: 0, limit };
  return !defend(s, t, n, ctx) && ctx.nodes <= limit;
}

/** 轮到进攻方：最少几手吃掉 t；maxN 手内吃不掉返回 -1 */
export function captureSteps(s: GoState, t: number, maxN = 5, limit = 200_000): number {
  for (let n = 1; n <= maxN; n++) {
    const ctx = { nodes: 0, limit };
    if (attack(s, t, n, ctx) && ctx.nodes <= limit) return n;
  }
  return -1;
}

/** 防守方（轮到它）最顽强的应法：让进攻方最晚才吃到；都一样就选气最多的 */
export function bestDefense(s: GoState, t: number, n: number, limit = 200_000): number {
  const moves = defenderMoves(s, t);
  let best = -1;
  let bestSteps = -1;
  let bestLibs = -1;
  for (const m of moves) {
    const u = cloneGo(s);
    playGo(u, m);
    let steps = captureSteps(u, t, n, limit);
    if (steps < 0) steps = 99;
    const libs = groupAt(u.board, u.size, t).libs.length;
    if (steps > bestSteps || (steps === bestSteps && libs > bestLibs)) {
      best = m;
      bestSteps = steps;
      bestLibs = libs;
    }
  }
  return best;
}
