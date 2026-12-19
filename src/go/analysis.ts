// 完整围棋的复盘：把电脑逐个局面的估计（胜率、目差、首选点）变成每一手的点评，
// 并按棋谱存在本机，同一盘再打开不用重算。

import { BLACK, WHITE, type Color } from '../game/rules.ts';
import { PASS } from './rules.ts';
import type { GoStep } from './katago/engine.ts';

export type GoTag = '' | 'good' | 'dubious' | 'bad';

export interface GoNote {
  /** 第几手（从 0 开始） */
  n: number;
  /** 下这一手的一方：下之前、下之后的胜率 */
  before: number;
  after: number;
  /** 下完以后黑的胜率、黑领先几目 */
  black: number;
  blackLead: number;
  /** 下之前电脑的首选 */
  best: number;
  tag: GoTag;
}

export interface GoAnalysis {
  v: 1;
  size: number;
  /** 空盘时黑的胜率、领先 */
  start: number;
  startLead: number;
  notes: GoNote[];
}

/** 胜率掉多少算疑问手、恶手 */
const DUBIOUS = 0.08;
const BAD = 0.2;

export const moverOf = (n: number): Color => (n % 2 === 0 ? BLACK : WHITE);

/** 开局这么多手不评"好棋"：9 路 7 手，13 路 10 手，19 路 15 手 */
const openingMoves = (size: number) => Math.round(size * 0.8);

/** 第 n 手的点评：prev 是下之前的局面，next 是下之后的 */
export function noteFor(moves: readonly number[], n: number, prev: GoStep, next: GoStep, size = 19): GoNote {
  const c = moverOf(n);
  const before = c === BLACK ? prev.black : 1 - prev.black;
  const after = c === BLACK ? next.black : 1 - next.black;
  const drop = before - after;
  const mv = moves[n];
  let tag: GoTag = '';
  if (mv === prev.best) {
    // 下在电脑首选上，而且这一手不那么显然、局面还没定：算好棋（开局几手选择多，不算）
    if (mv !== PASS && n >= openingMoves(size) && prev.bestP < 0.35 && before > 0.1 && before < 0.9) tag = 'good';
  } else if (drop >= BAD && before > 0.08) tag = 'bad';
  else if (drop >= DUBIOUS && before > 0.05) tag = 'dubious';
  return { n, before, after, black: next.black, blackLead: next.blackLead, best: prev.best, tag };
}

export function tallyGo(a: GoAnalysis, c: Color): { good: number; dubious: number; bad: number } {
  const k = { good: 0, dubious: 0, bad: 0 };
  for (const nt of a.notes) {
    if (!nt || moverOf(nt.n) !== c || !nt.tag) continue;
    k[nt.tag]++;
  }
  return k;
}

// ---------- 存在本机 ----------

const KEY = 'qipan.goAnalysis';
const MAX = 30;

interface Entry {
  k: string;
  a: GoAnalysis;
}

const keyOf = (moves: readonly number[], size: number) => `${size}:` + moves.map((m) => (m < 0 ? 'p' : m.toString(36))).join('.');

function load(): Entry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((e) => e && typeof e.k === 'string' && e.a?.v === 1) : [];
  } catch {
    return [];
  }
}

export function cachedGoAnalysis(moves: readonly number[], size: number): GoAnalysis | null {
  const k = keyOf(moves, size);
  const hit = load().find((e) => e.k === k);
  return hit && hit.a.notes.length === moves.length && hit.a.notes.every(Boolean) ? hit.a : null;
}

export function saveGoAnalysis(moves: readonly number[], a: GoAnalysis): void {
  const k = keyOf(moves, a.size);
  const list = [{ k, a }, ...load().filter((e) => e.k !== k)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // 存不下就算了，下次重算
  }
}
