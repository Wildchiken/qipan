// AI 分析 · 五子棋：对任意局面找出最好的三手，边算边给结果。

import { Engine } from '../ai/engine.ts';
import { winRate } from '../ai/analysis.ts';
import { BLACK, SIZE, other, type Color, type Rule } from '../game/rules.ts';
import type { LabResult, Pick, Ply } from './state.ts';

export interface LabGomokuOptions {
  /** 首选想多久；第二、三手各想它的一半 */
  timeMs?: number;
  maxDepth?: number;
  rule?: Rule;
}

const decided = (p: number) => p === 0 || p === 1;

export function analyzeLab(plies: readonly Ply[], c: Color, onUpdate: (r: LabResult) => void, opt: LabGomokuOptions = {}, engine = new Engine(SIZE)): LabResult {
  const timeMs = opt.timeMs ?? 900;
  const depth = opt.maxDepth ?? 10;
  const of = (x: Color) => plies.filter((p) => p.c === x).map((p) => p.i);
  engine.setStones(of(1), of(2), opt.rule);
  const result = (picks: Pick[], done: boolean): LabResult => {
    const p = picks[0]?.rate ?? 0.5;
    return { black: c === BLACK ? p : 1 - p, picks: [...picks], done };
  };
  const picks: Pick[] = [];
  const banned = new Set<number>();
  // 分数总偏向轮到走的一方：下完这一手再从对方那边看一次，两次取平均
  const rateOf = (move: number, score: number, ms: number): number => {
    const mine = winRate(score);
    if (decided(mine)) return mine;
    engine.play(move, c);
    const back = 1 - winRate(engine.analyzePosition(other(c), -1, ms, depth).score);
    engine.undo();
    return decided(back) ? back : (mine + back) / 2;
  };
  for (let k = 0; k < 3; k++) {
    const ms = k ? timeMs / 2 : timeMs;
    let e = engine.analyzePosition(c, -1, ms, depth, banned);
    // 空盘：引擎不挑点，先手就下天元
    if (e.best < 0 && !plies.length && !k) e = { ...e, best: (SIZE * SIZE - 1) / 2, score: 0 };
    if (e.best < 0) break;
    picks.push({ move: e.best, rate: rateOf(e.best, e.score, ms / 2) });
    banned.add(e.best);
    picks.sort((a, b) => b.rate - a.rate);
    onUpdate(result(picks, false));
  }
  const r = result(picks, true);
  onUpdate(r);
  return r;
}
