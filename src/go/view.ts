// 围棋棋盘的显示：按手数算出局面、提子淡影、打吃提示，以及落子前的一句提醒。

import { BLACK, type Color } from '../game/rules.ts';
import { t, type Key } from '../i18n.ts';
import type { Position } from '../ui/game-screen.ts';
import { KOMI, ataris, cloneGo, countArea, groupAt, legalPoints, newGo, playGo, whyIllegal, type GoState } from './rules.ts';

export function goLevelName(level: number): string {
  return t(`goLevel${level}` as Key);
}

export function goSubtitle(size: number, target: number): string {
  return `${t('goSizeName', { n: size })} · ${goWinText(target)}`;
}

/** 对局页、列表里的名字："围棋 · 9 路"、"吃子 · 9 路" */
export function goGameTitle(size: number, target: number): string {
  return `${t(target ? 'goTitle' : 'gameGo')} · ${t('goSizeName', { n: size })}`;
}

/** 怎么算赢（名字里已经写了几路） */
export function goWinText(target: number): string {
  return target ? t('goWin', { n: target }) : t('fullWin');
}

export function fullLevelName(level: number): string {
  return t(`fullLevel${level}` as Key);
}

/** 数子赢了几目：3.5 → "3.5 目" */
export function marginText(n: number): string {
  return t('goMargin', { n: Number.isInteger(n) ? n : n.toFixed(1) });
}

/** 谁领先几目（四舍五入到半目） */
export function leadText(lead: number): string {
  const r = Math.round(Math.abs(lead) * 2) / 2;
  if (r < 1) return t('goLeadEven');
  const n = Number.isInteger(r) ? r : r.toFixed(1);
  return lead > 0 ? t('goLeadB', { n }) : t('goLeadW', { n });
}

/** 依次摆出每一手之后的局面，按手数取（回看棋谱时来回拖很快） */
export class GoTimeline {
  private states: GoState[] = [];
  private moves: number[] = [];

  constructor(private readonly size: number) {}

  /** 换成新的棋谱：前面相同的部分沿用 */
  setMoves(moves: readonly number[]): void {
    let same = 0;
    while (same < moves.length && same < this.moves.length && moves[same] === this.moves[same]) same++;
    this.moves = [...moves];
    this.states.length = Math.min(this.states.length, same + 1);
    if (!this.states.length) this.states.push(newGo(this.size));
  }

  at(n: number): GoState {
    while (this.states.length <= n) {
      const s = cloneGo(this.states[this.states.length - 1]);
      playGo(s, this.moves[this.states.length - 1]);
      this.states.push(s);
    }
    return this.states[n];
  }

  get last(): GoState {
    return this.at(this.moves.length);
  }

  position(n: number, showLibs: boolean): Position {
    const s = this.at(n);
    const taken = s.lastTaken.map((idx) => ({ idx, color: (3 - ((s.last >= 0 && s.board[s.last]) || BLACK)) as Color }));
    const empty: number[] = [];
    const legal = new Set(legalPoints(s));
    for (let i = 0; i < s.board.length; i++) if (!s.board[i] && !legal.has(i)) empty.push(i);
    const a = showLibs ? ataris(s.board, s.size) : null;
    return { stones: s.board, taken, atari: a?.stones, libs: a?.libs, illegal: empty };
  }
}

/** 棋谱回放用：按手数给出局面（不标气） */
export function goReplayPosition(moves: readonly number[], size: number, dead?: readonly number[]): (n: number) => Position {
  const tl = new GoTimeline(size);
  tl.setMoves(moves);
  // 完整围棋数过子：最后一手的局面上画出地盘和死子
  const owner = dead ? countArea(tl.last.board, size, dead, KOMI).owner : null;
  return (n) => {
    const p = tl.position(n, false);
    return owner && n === moves.length ? { ...p, dead, territory: owner } : p;
  };
}

/** 预选点的一句话：能提几子、能不能直接赢、会不会送吃、打劫不能下 */
export function ghostHint(s: GoState, idx: number, target: number): string | null {
  const why = whyIllegal(s, idx);
  if (why === 'ko') return t('goKo');
  if (why) return null;
  const me = s.toMove;
  const u = cloneGo(s);
  const n = playGo(u, idx).length;
  if (n) {
    const c = me === BLACK ? t('whiteStones') : t('blackStones');
    return t('goCanTake', { c, n }) + (target > 0 && u.captures[me] >= target ? t('goCanWin') : '');
  }
  if (groupAt(u.board, u.size, idx).libs.length === 1) return t('goSelfAtari');
  return null;
}

const ZH_NUM = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** "提一子" 印章上的字 */
export function takeStampText(n: number): string {
  return t('goTakeStamp', { n: ZH_NUM[n] && t('gameGo') === '围棋' ? ZH_NUM[n] : n });
}
