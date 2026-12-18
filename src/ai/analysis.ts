// 复盘分析：逐手让引擎重新看一遍，标出好棋、疑问手、败着和"错过必胜"。
// 纯计算，在后台线程里跑（analysis-worker.ts），测试和脚本也直接调用。

import { Engine, F_43, F_FIVE, F_FOUR, F_WIN, WIN_SCORE, type PositionEval } from './engine.ts';
import { BLACK, colorOfMove, forbiddenPoints, other, replay, type Color, type Rule } from '../game/rules.ts';

export type NoteTag = '' | 'good' | 'dubious' | 'bad' | 'miss';

/** 为什么这样评：界面按它拼出一句话 */
export type NoteWhy =
  | ''
  | 'missFive' // 自己能成五没下
  | 'missOpenFour' // 能直接成活四（或双四）没下
  | 'miss43' // 能下四三没下
  | 'missVcf' // 能连续冲四取胜没下
  | 'noBlockFive' // 对方冲四没挡
  | 'noBlockThree' // 对方活三没挡
  | 'better' // 有明显更好的点
  | 'startVcf' // 好棋：开始连续冲四
  | 'onlyMove'; // 好棋：唯一的好点

export interface MoveNote {
  /** 第几手（从 0 开始） */
  n: number;
  /** 电脑推荐的点 */
  best: number;
  tag: NoteTag;
  why: NoteWhy;
  /** 下这一手的一方：下之前（按最佳应对）和下之后的胜率 */
  before: number;
  after: number;
  /** 这一手之后黑棋的胜率（画曲线用） */
  black: number;
}

export interface GameAnalysis {
  v: 1;
  /** 开局时黑棋的胜率 */
  start: number;
  notes: MoveNote[];
}

/** 分数换成胜率。K 按自对弈的分数分布定：普通优势在 60%～75% 之间 */
const K = 9000;

export function winRate(score: number): number {
  if (score > WIN_SCORE / 2) return 1;
  if (score < -WIN_SCORE / 2) return 0;
  const p = 1 / (1 + Math.exp(-score / K));
  return Math.min(0.97, Math.max(0.03, p));
}

const BAD = 0.3;
const DUBIOUS = 0.12;
const ONLY = 0.3;

export interface AnalyzeOptions {
  timeMs?: number;
  maxDepth?: number;
  /** 职业规则：黑棋不推荐禁手点 */
  rule?: Rule;
  /** 开局摆子到第几手为止（Swap2）：这几手只算胜率，不评好坏 */
  openEnd?: number;
}

interface Raw {
  e: PositionEval;
  /** 轮到走的一方按最佳应对的胜率（只看这一个局面的搜索） */
  rate: number;
  oppFives: number;
  oppWins: number;
  oppWinsAfter: number;
  fivePts: number[];
  playedFlags: number;
  bestFlags: number;
}

const decisive = (p: number) => p === 0 || p === 1;

/**
 * 分析整盘棋。每个局面单独搜一次；为了不让相邻两手的估值来回跳，
 * "下完这一手"的胜率取两次搜索的平均：这一手在本局面里的分，和对方在下一个局面里的最佳分。
 * 所以第 i 手要等第 i+1 个局面算完才能定下来，回调会晚一手。
 */
export function analyzeGame(
  moves: readonly number[],
  onNote?: (note: MoveNote, start: number) => void,
  opts: AnalyzeOptions = {},
  engine = new Engine(15),
): GameAnalysis {
  const notes: MoveNote[] = [];
  const raws: Raw[] = [];
  let start = 0.5;
  const vcfSeen: [boolean, boolean] = [false, false];
  const renju = opts.rule === 'renju';
  const openEnd = renju ? (opts.openEnd ?? 0) : 0;

  const finalize = (i: number) => {
    const c = colorOfMove(i);
    const r = raws[i];
    const nxt = raws[i + 1];
    const playedRate = winRate(r.e.played);
    let after = playedRate;
    if (!decisive(playedRate) && nxt && !decisive(nxt.rate)) after = (playedRate + (1 - nxt.rate)) / 2;
    else if (!decisive(playedRate) && nxt && decisive(nxt.rate)) after = 1 - nxt.rate;
    const prev = notes[i - 1];
    let before = r.rate;
    if (prev && !decisive(r.rate)) before = (r.rate + (1 - prev.after)) / 2;
    if (i === 0) start = c === BLACK ? before : 1 - before;
    const drop = before - after;

    let tag: NoteTag = '';
    let why: NoteWhy = '';
    const hadVcf = r.e.vcf >= 0;
    const ci = c - 1;
    if (i < openEnd) {
      // 开局摆子：摆的人不一定执这个颜色，不评
    } else if (hadVcf && after < 1) {
      tag = 'miss';
      const f = r.bestFlags;
      why = f & F_FIVE ? 'missFive' : f & F_WIN ? 'missOpenFour' : f & F_43 ? 'miss43' : 'missVcf';
    } else if (drop >= DUBIOUS && moves[i] !== r.e.best) {
      // 一手直接把棋下输了（对方下一步起就是必胜），不管原来局势如何都算败着
      tag = drop >= BAD || (after === 0 && before >= 0.08) ? 'bad' : 'dubious';
      if (r.oppFives > 0 && !r.fivePts.includes(moves[i]) && !(r.playedFlags & F_FIVE)) why = 'noBlockFive';
      else if (r.oppWins > 0 && !(r.playedFlags & F_FOUR) && r.oppWinsAfter > 0) why = 'noBlockThree';
      else why = 'better';
    } else if (moves[i] === r.e.best || drop <= 0.02) {
      if (hadVcf && !vcfSeen[ci] && !(r.playedFlags & F_FIVE)) {
        tag = 'good';
        why = 'startVcf';
      } else if (!hadVcf && r.e.second >= 0 && before > 0.15 && before < 0.97 && r.rate - winRate(r.e.secondScore) >= ONLY) {
        tag = 'good';
        why = 'onlyMove';
      }
    }
    vcfSeen[ci] = hadVcf;
    const note: MoveNote = { n: i, best: r.e.best, tag, why, before, after, black: c === BLACK ? after : 1 - after };
    notes.push(note);
    onNote?.(note, start);
  };

  for (let i = 0; i < moves.length; i++) {
    const c = colorOfMove(i);
    const opp = other(c);
    const played = moves[i];
    engine.setPosition(moves.slice(0, i));
    const th = engine.threats(opp);
    const fivePts = engine.fivePoints(opp);
    const playedFlags = engine.flagsAt(played, c);
    const banned = renju && c === BLACK ? new Set(forbiddenPoints(replay(moves.slice(0, i), undefined, 'renju').board)) : undefined;
    const e = engine.analyzePosition(c, played, opts.timeMs ?? 260, opts.maxDepth ?? 8, banned);
    engine.setPosition(moves.slice(0, i));
    const bestFlags = e.best >= 0 ? engine.flagsAt(e.best, c) : 0;
    let oppWinsAfter = 0;
    if (th.wins > 0) {
      engine.setPosition(moves.slice(0, i + 1));
      oppWinsAfter = engine.threats(opp).wins;
    }
    raws.push({ e, rate: winRate(e.score), oppFives: th.fives, oppWins: th.wins, oppWinsAfter, fivePts, playedFlags, bestFlags });
    if (i >= 1) finalize(i - 1);
  }
  if (moves.length) finalize(moves.length - 1);
  return { v: 1, start, notes };
}

/** 一方的统计：好棋、疑问、败着、错过必胜各几次 */
export function tally(a: GameAnalysis, color: Color): Record<Exclude<NoteTag, ''>, number> {
  const out = { good: 0, dubious: 0, bad: 0, miss: 0 };
  for (const n of a.notes) if (n.tag && colorOfMove(n.n) === color) out[n.tag]++;
  return out;
}
