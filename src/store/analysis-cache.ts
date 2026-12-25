// 分析结果按棋谱存在本机，同一盘棋再打开不用重算。五子棋和围棋各存一份，各留最近几十盘。

import type { GameAnalysis } from '../ai/analysis.ts';
import { readJSON, writeJSON } from '../modes/types.ts';

interface Entry<A> {
  k: string;
  a: A;
}

export class AnalysisCache<A extends { v: number; notes: readonly unknown[] }> {
  constructor(
    private readonly key: string,
    private readonly max: number,
  ) {}

  private load(): Entry<A>[] {
    const raw = readJSON<Entry<A>[]>(this.key);
    return Array.isArray(raw) ? raw.filter((e) => e && typeof e.k === 'string' && e.a?.v === 1 && Array.isArray(e.a.notes)) : [];
  }

  /** prefix 区分规则、路数；每一手都算完了的才算数 */
  get(prefix: string, moves: readonly number[]): A | null {
    const k = prefix + movesKey(moves);
    const a = this.load().find((e) => e.k === k)?.a;
    return a && a.notes.length === moves.length && a.notes.every(Boolean) ? a : null;
  }

  set(prefix: string, moves: readonly number[], a: A): void {
    const k = prefix + movesKey(moves);
    writeJSON(this.key, [{ k, a }, ...this.load().filter((e) => e.k !== k)].slice(0, this.max));
  }
}

const movesKey = (moves: readonly number[]) => moves.map((m) => (m < 0 ? 'p' : m.toString(36))).join('.');

const gomoku = new AnalysisCache<GameAnalysis>('qipan.analysis', 40);
// 职业规则的分析不一样（避开禁手、开局不评），键前面加上规则；r2 是算棋时整盘都按禁手来以后的
const prefixOf = (rule?: string) => (rule === 'renju' ? 'r2:' : '');

export const cachedAnalysis = (moves: readonly number[], rule?: string): GameAnalysis | null => gomoku.get(prefixOf(rule), moves);
export const saveAnalysis = (moves: readonly number[], a: GameAnalysis, rule?: string): void => gomoku.set(prefixOf(rule), moves, a);
