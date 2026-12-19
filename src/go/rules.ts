// 围棋规则：气、提子、禁止自杀、打劫（不能马上提回），吃子围棋的胜负，以及完整围棋的停一手和数子。
// 棋子编号和五子棋一样：idx = y * size + x，左上角是 0。停一手记作 PASS（-1），只有完整围棋有。

import { BLACK, WHITE, EMPTY, type Color, type GameResult } from '../game/rules.ts';

export type GoSize = 7 | 9 | 13 | 19;
/** 吃子围棋的路数 */
export const GO_SIZES: readonly GoSize[] = [7, 9];
/** 完整围棋的路数 */
export const FULL_SIZES: readonly GoSize[] = [9, 13, 19];
/** 吃子目标；0 表示完整围棋（数子，不比吃子） */
export type GoTarget = 0 | 1 | 3 | 5;
export const GO_TARGETS: readonly GoTarget[] = [1, 3, 5];

export interface GoCfg {
  size: GoSize;
  /** 先吃到几个子赢；0 是完整围棋 */
  target: GoTarget;
}

export const DEFAULT_GO: GoCfg = { size: 9, target: 5 };

/** 停一手 */
export const PASS = -1;
/** 完整围棋：中国规则数子，黑贴 7.5 子 */
export const KOMI = 7.5;

export const isFull = (cfg: GoCfg): boolean => cfg.target === 0;

export function isGoSize(v: unknown): v is GoSize {
  return v === 7 || v === 9 || v === 13 || v === 19;
}
/** 吃子目标（1、3、5） */
export function isGoTarget(v: unknown): v is GoTarget {
  return v === 1 || v === 3 || v === 5;
}
/** 路数和目标搭配得上：吃子 7、9 路；完整 9、13、19 路 */
export function isGoCfg(v: unknown): v is GoCfg {
  const c = v as GoCfg | null;
  if (!c || typeof c !== 'object') return false;
  if (c.target === 0) return c.size === 9 || c.size === 13 || c.size === 19;
  return isGoTarget(c.target) && (c.size === 7 || c.size === 9);
}

export interface GoState {
  size: number;
  board: Uint8Array;
  /** 各方吃掉对方的子数：captures[BLACK] 是黑棋吃掉的白子 */
  captures: [number, number, number];
  /** 该谁下 */
  toMove: Color;
  /** 打劫：这一手不能下的点；没有是 -1 */
  ko: number;
  /** 上一手提掉的子 */
  lastTaken: number[];
  /** 上一手；停一手是 PASS */
  last: number;
  /** 连着停了几手（两手就终局） */
  passes: number;
}

const NEIGHBORS = new Map<number, Int16Array[]>();

/** 每个点的上下左右邻点 */
export function neighbors(size: number): Int16Array[] {
  let n = NEIGHBORS.get(size);
  if (!n) {
    n = [];
    for (let i = 0; i < size * size; i++) {
      const x = i % size;
      const y = Math.floor(i / size);
      const list: number[] = [];
      if (x > 0) list.push(i - 1);
      if (x < size - 1) list.push(i + 1);
      if (y > 0) list.push(i - size);
      if (y < size - 1) list.push(i + size);
      n.push(Int16Array.from(list));
    }
    NEIGHBORS.set(size, n);
  }
  return n;
}

export function newGo(size: number): GoState {
  return { size, board: new Uint8Array(size * size), captures: [0, 0, 0], toMove: BLACK, ko: -1, lastTaken: [], last: -1, passes: 0 };
}

export function cloneGo(s: GoState): GoState {
  return { ...s, board: s.board.slice(), captures: [...s.captures] as GoState['captures'], lastTaken: [...s.lastTaken] };
}

export interface Group {
  stones: number[];
  libs: number[];
}

/** idx 所在的一块棋和它的气 */
export function groupAt(board: ArrayLike<number>, size: number, idx: number): Group {
  const c = board[idx];
  const nb = neighbors(size);
  const seen = new Uint8Array(size * size);
  const libSeen = new Uint8Array(size * size);
  const stones: number[] = [];
  const libs: number[] = [];
  const stack = [idx];
  seen[idx] = 1;
  while (stack.length) {
    const p = stack.pop()!;
    stones.push(p);
    for (const q of nb[p]) {
      const v = board[q];
      if (v === EMPTY) {
        if (!libSeen[q]) {
          libSeen[q] = 1;
          libs.push(q);
        }
      } else if (v === c && !seen[q]) {
        seen[q] = 1;
        stack.push(q);
      }
    }
  }
  return { stones, libs };
}

/** 棋盘上所有的块 */
export function allGroups(board: ArrayLike<number>, size: number): (Group & { color: Color })[] {
  const seen = new Uint8Array(size * size);
  const out: (Group & { color: Color })[] = [];
  for (let i = 0; i < size * size; i++) {
    if (!board[i] || seen[i]) continue;
    const g = groupAt(board, size, i);
    for (const p of g.stones) seen[p] = 1;
    out.push({ ...g, color: board[i] as Color });
  }
  return out;
}

export type Illegal = 'occupied' | 'suicide' | 'ko';

/** 这一手为什么不能下；能下返回 null */
export function whyIllegal(s: GoState, idx: number): Illegal | null {
  if (idx < 0 || idx >= s.size * s.size || s.board[idx] !== EMPTY) return 'occupied';
  if (idx === s.ko) return 'ko';
  const c = s.toMove;
  const o = 3 - c;
  const nb = neighbors(s.size)[idx];
  for (const q of nb) if (s.board[q] === EMPTY) return null;
  // 没有空的邻点：要么能提掉对方，要么连上一块还有别的气的自己的棋
  s.board[idx] = c;
  try {
    for (const q of nb) {
      const v = s.board[q];
      if (v === o && groupAt(s.board, s.size, q).libs.length === 0) return null;
    }
    for (const q of nb) {
      if (s.board[q] === c && groupAt(s.board, s.size, q).libs.length > 0) return null;
    }
    return 'suicide';
  } finally {
    s.board[idx] = EMPTY;
  }
}

export function isLegal(s: GoState, idx: number): boolean {
  return whyIllegal(s, idx) === null;
}

/** 该下的一方所有能下的点 */
export function legalPoints(s: GoState): number[] {
  const out: number[] = [];
  for (let i = 0; i < s.size * s.size; i++) if (isLegal(s, i)) out.push(i);
  return out;
}

/** 下一手（就地修改），返回提掉的子；不合法时抛错。idx 是 PASS 就是停一手 */
export function playGo(s: GoState, idx: number): number[] {
  if (idx === PASS) {
    s.toMove = (3 - s.toMove) as Color;
    s.ko = -1;
    s.lastTaken = [];
    s.last = PASS;
    s.passes++;
    return [];
  }
  const why = whyIllegal(s, idx);
  if (why) throw new Error(`不能下在这里：${why}`);
  const c = s.toMove;
  const o = 3 - c;
  s.board[idx] = c;
  const taken: number[] = [];
  for (const q of neighbors(s.size)[idx]) {
    if (s.board[q] !== o) continue;
    const g = groupAt(s.board, s.size, q);
    if (g.libs.length) continue;
    for (const p of g.stones) {
      s.board[p] = EMPTY;
      taken.push(p);
    }
  }
  s.captures[c] += taken.length;
  // 提一子、自己这颗子也只有一口气（就是刚提掉的点）：对方下一手不能马上提回
  s.ko = -1;
  if (taken.length === 1) {
    const g = groupAt(s.board, s.size, idx);
    if (g.stones.length === 1 && g.libs.length === 1 && g.libs[0] === taken[0]) s.ko = taken[0];
  }
  s.toMove = o as Color;
  s.lastTaken = taken;
  s.last = idx;
  s.passes = 0;
  return taken;
}

/** 从头摆出整盘棋；有不合法的手抛错 */
export function replayGo(moves: readonly number[], size: number): GoState {
  const s = newGo(size);
  moves.forEach((m, n) => {
    try {
      playGo(s, m);
    } catch {
      throw new Error(`第 ${n + 1} 手不合法`);
    }
  });
  return s;
}

/** 吃子围棋的胜负：先吃够目标的赢；该下的一方无处可下时，吃得多的赢 */
export function captureResult(s: GoState, target: number): GameResult | null {
  if (s.captures[BLACK] >= target) return { winner: BLACK, reason: 'capture' };
  if (s.captures[WHITE] >= target) return { winner: WHITE, reason: 'capture' };
  if (legalPoints(s).length === 0) {
    const b = s.captures[BLACK];
    const w = s.captures[WHITE];
    return b === w ? { winner: 0, reason: 'draw' } : { winner: b > w ? BLACK : WHITE, reason: 'noMoves' };
  }
  return null;
}

/** 只剩一口气的块：子和那口气（看气提示用） */
export function ataris(board: ArrayLike<number>, size: number): { stones: number[]; libs: number[] } {
  const stones: number[] = [];
  const libs = new Set<number>();
  for (const g of allGroups(board, size)) {
    if (g.libs.length !== 1) continue;
    stones.push(...g.stones);
    libs.add(g.libs[0]);
  }
  return { stones, libs: [...libs] };
}

/** 吃子围棋的一盘：棋盘、规则、谁先吃够。完整围棋只有认输能从棋谱看出胜负，数子要另算 */
export function goGameOver(moves: readonly number[], cfg: GoCfg): { state: GoState; result: GameResult | null } {
  const state = replayGo(moves, cfg.size);
  return { state, result: isFull(cfg) ? null : captureResult(state, cfg.target) };
}

/** 完整围棋：双方连着停一手，进入点死子、数子 */
export const bothPassed = (s: GoState): boolean => s.passes >= 2;

export interface AreaCount {
  /** 每个点算谁的：1 黑、2 白、0 都不算（单官、双活的公气） */
  owner: Uint8Array;
  black: number;
  white: number;
  /** 黑子数 + 黑空 − 白子数 − 白空 − 贴子：正数黑胜 */
  margin: number;
}

/**
 * 中国规则数子：先把 dead 里的子当死子拿掉（算对方的），
 * 然后每个点：有子算子的颜色；空的地方只挨着一种颜色就算那一方，两边都挨着就不算。
 */
export function countArea(board: ArrayLike<number>, size: number, dead: Iterable<number> = [], komi = KOMI): AreaCount {
  const n = size * size;
  const b = Uint8Array.from(board as ArrayLike<number>);
  for (const i of dead) b[i] = EMPTY;
  const owner = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const nb = neighbors(size);
  for (let i = 0; i < n; i++) {
    if (b[i]) {
      owner[i] = b[i];
      continue;
    }
    if (seen[i]) continue;
    const region: number[] = [];
    let touch = 0;
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      region.push(p);
      for (const q of nb[p]) {
        if (b[q]) touch |= b[q];
        else if (!seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (touch === BLACK || touch === WHITE) for (const p of region) owner[p] = touch;
  }
  let black = 0;
  let white = 0;
  for (let i = 0; i < n; i++) {
    if (owner[i] === BLACK) black++;
    else if (owner[i] === WHITE) white++;
  }
  return { owner, black, white, margin: black - white - komi };
}

/** 数子的胜负 */
export function scoreResult(c: AreaCount): GameResult {
  if (c.margin === 0) return { winner: 0, reason: 'score', margin: 0 };
  return { winner: c.margin > 0 ? BLACK : WHITE, reason: 'score', margin: Math.abs(c.margin) };
}

/** 点死子时点了一颗子：整块一起切换 */
export function toggleDead(board: ArrayLike<number>, size: number, dead: ReadonlySet<number>, idx: number): Set<number> {
  const out = new Set(dead);
  if (!board[idx]) return out;
  const stones = groupAt(board, size, idx).stones;
  const on = !out.has(idx);
  for (const p of stones) {
    if (on) out.add(p);
    else out.delete(p);
  }
  return out;
}
