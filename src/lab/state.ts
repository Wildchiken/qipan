// AI 分析（自由摆棋）的局面：一串"谁下在哪"，不要求黑白交替，想摆成什么样都行。

import { BLACK, SIZE, fiveThrough, other, type Color } from '../game/rules.ts';
import { cloneGo, isLegal, newGo, playGo, type GoState } from '../go/rules.ts';

export interface Ply {
  /** 下在哪；围棋停一手是 PASS */
  i: number;
  c: Color;
}

/** 落子方式：黑白轮流，或者只放一种颜色（摆局面用） */
export type PlaceMode = 'turn' | 'black' | 'white';

export interface Pick {
  move: number;
  /** 轮到的一方下在这里之后的胜率 */
  rate: number;
  /** 围棋：轮到的一方领先几目 */
  lead?: number;
}

export interface LabResult {
  /** 黑棋胜率 0–1 */
  black: number;
  /** 围棋：黑棋领先几目 */
  blackLead?: number;
  /** 最好的几手，第一个是首选 */
  picks: Pick[];
  /** 围棋：每个点归黑的程度，1 黑、−1 白 */
  own?: Float32Array;
  done: boolean;
}

/** 下一颗放什么颜色；电脑也总是替这一方算 */
export function nextColor(plies: readonly Ply[], mode: PlaceMode): Color {
  if (mode === 'black') return 1;
  if (mode === 'white') return 2;
  return plies.length ? other(plies[plies.length - 1].c) : BLACK;
}

/** 换成 c 来下：不是正常轮到的一方，打劫和停一手都不算数了 */
function turnTo(s: GoState, c: Color): GoState {
  const u = cloneGo(s);
  if (u.toMove !== c) {
    u.toMove = c;
    u.ko = -1;
    u.passes = 0;
  }
  return u;
}

/** 每一手之后的局面（第一个是空盘）；有不合法的着法就抛错 */
export function goStates(plies: readonly Ply[], size: number): GoState[] {
  const out = [newGo(size)];
  for (const p of plies) {
    const u = turnTo(out[out.length - 1], p.c);
    if (p.i >= 0 && !isLegal(u, p.i)) throw new Error(`illegal ${p.i}`);
    playGo(u, p.i);
    out.push(u);
  }
  return out;
}

/** 轮到 c 下的当前局面 */
export function goNow(plies: readonly Ply[], size: number, c: Color): GoState {
  const all = goStates(plies, size);
  const s = turnTo(all[all.length - 1], c);
  // 自由摆棋不会"终局"：连停两手以后照样往下算
  if (s.passes >= 2) s.passes = 0;
  return s;
}

/** 给 KataGo 看的局面和最近几手：它假定双方交替，所以只留下最后交替着下的那一段 */
export function goHistory(plies: readonly Ply[], size: number, c: Color): { states: GoState[]; moves: number[] } {
  const all = goStates(plies, size);
  const now = goNow(plies, size, c);
  let from = plies.length;
  let want = other(c);
  if (now.passes === all[all.length - 1].passes) {
    while (from > 0 && plies[from - 1].c === want) {
      from--;
      want = other(want);
    }
  }
  return { states: [...all.slice(from, -1), now], moves: plies.slice(from).map((p) => p.i) };
}

export function gomokuBoard(plies: readonly Ply[]): Uint8Array {
  const b = new Uint8Array(SIZE * SIZE);
  for (const p of plies) b[p.i] = p.c;
  return b;
}

/** 五子棋：有没有人已经连成五 */
export function gomokuFive(plies: readonly Ply[]): { line: number[]; c: Color } | null {
  const b = gomokuBoard(plies);
  for (const p of plies) {
    const line = fiveThrough(b, p.i);
    if (line) return { line, c: p.c };
  }
  return null;
}
