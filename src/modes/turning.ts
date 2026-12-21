// 输棋以后找转折点，以及和电脑下的分档战绩。纯计算，不碰界面。

import { BLACK, WHITE, type Color } from '../game/rules.ts';
import type { NoteWhy } from '../ai/analysis.ts';
import { ladderEscapes } from '../go/ai.ts';
import { cloneGo, groupAt, isLegal, neighbors, newGo, playGo, type GoState } from '../go/rules.ts';
import { outcome, type GameRecord } from '../store/records.ts';

export interface Turning {
  /** 第几手（从 0 开始）；一定是本人下的 */
  n: number;
  /** 更好的点；没有是 -2（-1 是停一手） */
  best: number;
  kind: 'slip' | 'selfAtari' | 'unsaved' | 'late';
  why?: NoteWhy;
  /** slip：下之前、下之后的胜率 */
  before?: number;
  after?: number;
  /** 吃子围棋：丢了几子 */
  stones?: number;
}

export const NO_POINT = -2;

interface RateNote {
  n: number;
  best: number;
  before: number;
  after: number;
  why?: NoteWhy;
}

const moverOf = (n: number): Color => (n % 2 === 0 ? BLACK : WHITE);

/**
 * 按逐手胜率找：最后一次"本来还有得下、这一手之后就落后"的那一手，后面再没扳回来。
 * 没有这样的一手，就取掉得最多的一手；都不明显就是没有转折点。
 */
export function turningFromNotes(notes: readonly RateNote[], me: Color): Turning | null {
  const mine = notes.filter((x) => x && moverOf(x.n) === me && x.before - x.after >= 0.12);
  const flip = [...mine].reverse().find((x) => x.before >= 0.4 && x.after < 0.4);
  const worst = mine.reduce<RateNote | null>((a, b) => (!a || b.before - b.after > a.before - a.after ? b : a), null);
  const hit = flip ?? worst;
  return hit ? { n: hit.n, best: hit.best, kind: 'slip', why: hit.why, before: hit.before, after: hit.after } : null;
}

/** 轮到 owner：idx 这块只剩一口气，走哪里能让它回到两口气以上（而且征不死） */
function rescue(s: GoState, idx: number): number {
  const g = groupAt(s.board, s.size, idx);
  const owner = s.board[idx];
  const tries: number[] = [];
  for (const p of g.stones)
    for (const q of neighbors(s.size)[p]) {
      if (!s.board[q] || s.board[q] === owner) continue;
      const e = groupAt(s.board, s.size, q);
      if (e.libs.length === 1) tries.push(e.libs[0]);
    }
  tries.push(g.libs[0]);
  for (const m of new Set(tries)) {
    if (!isLegal(s, m)) continue;
    const u = cloneGo(s);
    playGo(u, m);
    const after = groupAt(u.board, u.size, idx);
    if (after.libs.length < 2) continue;
    // 对方从任意一口气紧上来，都还跑得掉才算救活
    const holds = after.libs.every((a) => {
      if (!isLegal(u, a)) return true;
      const v = cloneGo(u);
      playGo(v, a);
      return !v.board[idx] ? false : ladderEscapes(v, idx);
    });
    if (holds) return m;
  }
  return NO_POINT;
}

/** 吃子围棋没有逐手胜率：找丢子最多的那一次，往回看是哪一手没处理好 */
export function captureTurning(moves: readonly number[], size: number, me: Color): Turning | null {
  const states: GoState[] = [newGo(size)];
  let loss: { k: number; stones: number[] } | null = null;
  for (let k = 0; k < moves.length; k++) {
    const u: GoState = cloneGo(states[k]);
    const taken = playGo(u, moves[k]);
    states.push(u);
    if (moverOf(k) !== me && taken.length && (!loss || taken.length >= loss.stones.length)) loss = { k, stones: [...taken] };
  }
  if (!loss) return null;
  const n = loss.stones.length;
  // 这块里最早下的一颗：顺着它往回看
  const idx = loss.stones.reduce((a, b) => (firstPlayed(moves, b, loss!.k) < firstPlayed(moves, a, loss!.k) ? b : a));
  let late = -1;
  for (let m = loss.k - 1; m >= 0; m -= 2) {
    const before = states[m];
    const own = before.board[idx] === me;
    if (!own) {
      // 这块就是从这一手开始的
      if (m === loss.k - 1) return { n: m, best: NO_POINT, kind: 'selfAtari', stones: n };
      late = m;
      break;
    }
    const g = groupAt(before.board, size, idx);
    if (g.libs.length >= 2) {
      if (m === loss.k - 1) return { n: m, best: NO_POINT, kind: 'selfAtari', stones: n };
      late = m;
      break;
    }
    const best = rescue(before, idx);
    if (best !== NO_POINT && best !== moves[m]) return { n: m, best, kind: 'unsaved', stones: n };
  }
  return late >= 0 ? { n: late, best: NO_POINT, kind: 'late', stones: n } : null;
}

function firstPlayed(moves: readonly number[], idx: number, before: number): number {
  // 同一个点可能提掉又下：取最后一次落子
  for (let k = before - 1; k >= 0; k--) if (moves[k] === idx) return k;
  return before;
}

export type AIGame = 'gomoku' | 'capture' | 'full';

export const aiGameOf = (r: GameRecord): AIGame => (r.game === 'go' ? (r.go?.target === 0 ? 'full' : 'capture') : 'gomoku');

export interface LevelStat {
  w: number;
  l: number;
  d: number;
  /** 最近连胜（正）或连负（负）几盘 */
  streak: number;
}

/** 和某一档电脑的战绩；从中间重下的不算。records 按时间从新到旧 */
export function levelStat(records: readonly GameRecord[], game: AIGame, level: number): LevelStat {
  const out: LevelStat = { w: 0, l: 0, d: 0, streak: 0 };
  let open = true;
  for (const r of records) {
    if (r.mode !== 'ai' || r.retry || r.level !== level || aiGameOf(r) !== game) continue;
    const o = outcome(r);
    if (o === 'win') out.w++;
    else if (o === 'loss') out.l++;
    else out.d++;
    if (!open) continue;
    if (o === 'win' && out.streak >= 0) out.streak++;
    else if (o === 'loss' && out.streak <= 0) out.streak--;
    else open = false;
  }
  return out;
}
