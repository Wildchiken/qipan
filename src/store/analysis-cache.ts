// 分析结果按棋谱存在本机，同一盘棋再打开不用重算。最多留 40 盘。

import type { GameAnalysis } from '../ai/analysis.ts';

const KEY = 'qipan.analysis';
const MAX = 40;

interface Entry {
  k: string;
  a: GameAnalysis;
}

// 职业规则的分析不一样（避开禁手、开局不评），键前面加上规则
const movesKey = (moves: readonly number[], rule = 'free') =>
  (rule === 'renju' ? 'r:' : '') + moves.map((m) => m.toString(36)).join('.');

function load(): Entry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((e) => e && typeof e.k === 'string' && e.a?.v === 1) : [];
  } catch {
    return [];
  }
}

export function cachedAnalysis(moves: readonly number[], rule?: string): GameAnalysis | null {
  const k = movesKey(moves, rule);
  const hit = load().find((e) => e.k === k);
  return hit && hit.a.notes.length === moves.length ? hit.a : null;
}

export function saveAnalysis(moves: readonly number[], a: GameAnalysis, rule?: string): void {
  const k = movesKey(moves, rule);
  const list = [{ k, a }, ...load().filter((e) => e.k !== k)].slice(0, MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // 存不下就算了，下次重算
  }
}
