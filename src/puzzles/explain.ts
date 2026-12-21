// 解开一道题以后逐手讲解：每一手之后的棋盘，和一句话说清这手在干什么。纯函数，按棋形和气来说，不靠预先写好的文字。

import { Engine } from '../ai/engine.ts';
import { coordName } from '../game/rules.ts';
import { groupAt, newGo, playGo } from '../go/rules.ts';
import type { Key } from '../i18n.ts';
import type { Puzzle } from './data.ts';

export interface ExplainedStep {
  stones: Uint8Array;
  /** 这一手下在哪；开头和"没处可应"是 -1 */
  move: number;
  /** 吃子、逃子题：题目说的那块棋 */
  target?: number[];
  key: Key;
  vars?: Record<string, string | number>;
}

type Said = Pick<ExplainedStep, 'key' | 'vars'>;

/** 第 0 项是题面，之后每下一手一项 */
export function explain(p: Puzzle, moves: readonly number[]): ExplainedStep[] {
  return p.game === 'gomoku' ? explainGomoku(p, moves) : explainGo(p, moves);
}

function explainGomoku(p: Puzzle, moves: readonly number[]): ExplainedStep[] {
  const e = new Engine(p.size);
  e.setStones(p.b, p.w);
  const stones = new Uint8Array(p.size * p.size);
  for (const i of p.b) stones[i] = 1;
  for (const i of p.w) stones[i] = 2;
  const out: ExplainedStep[] = [{ stones: stones.slice(), move: -1, key: 'xpStart' }];
  moves.forEach((m, n) => {
    const c = n % 2 === 0 ? 1 : 2;
    const five = e.fivePoints(c).includes(m);
    const blocks = e.fivePoints(c === 1 ? 2 : 1).includes(m);
    e.play(m, c);
    stones[m] = c;
    const fives = e.fivePoints(c);
    let said: Said;
    if (five) said = { key: 'xpFive' };
    else if (c === 2) said = { key: blocks ? (fives.length ? 'xpWBlockFour' : 'xpWBlock') : 'xpWBest' };
    else if (p.kind === 'defend') said = { key: 'xpDefend' };
    else if (fives.length > 1) said = { key: 'xpTwoFives', vars: { a: coordName(fives[0], p.size), b: coordName(fives[1], p.size) } };
    else if (fives.length) said = { key: blocks ? 'xpBlockAndFour' : 'xpFour', vars: { c: coordName(fives[0], p.size) } };
    else if (blocks) said = { key: 'xpBlock' };
    else said = { key: e.threats(1).wins > 0 ? 'xpThree' : 'xpQuiet' };
    out.push({ stones: stones.slice(), move: m, ...said });
  });
  return out;
}

function explainGo(p: Puzzle, moves: readonly number[]): ExplainedStep[] {
  const s = newGo(p.size);
  for (const i of p.b) s.board[i] = 1;
  for (const i of p.w) s.board[i] = 2;
  s.toMove = 1;
  const t = p.target!;
  const group = () => (s.board[t] ? groupAt(s.board, p.size, t) : { stones: [], libs: [] });
  const libs = () => group().libs.length;
  const out: ExplainedStep[] = [{ stones: s.board.slice(), move: -1, target: group().stones, key: p.kind === 'escape' ? 'xpStartEscape' : 'xpStartGo', vars: { n: libs() } }];
  moves.forEach((m, k) => {
    let took = 0;
    if (m < 0) s.toMove = 1;
    else took = playGo(s, m).length;
    const n = libs();
    let key: Key;
    if (m < 0) key = 'xpWNone';
    else if (k % 2) key = took ? 'xpWTake' : 'xpWRun';
    else if (p.kind === 'escape') key = took ? 'xpEscapeTake' : 'xpEscape';
    else key = n === 0 ? 'xpTaken' : n === 1 ? 'xpAtari' : 'xpSqueeze';
    out.push({ stones: s.board.slice(), move: m, target: group().stones, key, vars: { n, k: took } });
  });
  return out;
}
