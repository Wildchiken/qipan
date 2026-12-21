// 对局记录：每盘下完存一条在本机，棋谱页列出来，可以打开复盘。

import { replay, type Color, type GameResult, type Rule } from '../game/rules.ts';
import { isGoCfg, replayGo, type GoCfg } from '../go/rules.ts';

export type RecordMode = 'ai' | 'online' | 'local';

export interface GameRecord {
  /** 本机唯一编号，也用来去重（同一盘不会存两次） */
  id: string;
  mode: RecordMode;
  moves: number[];
  result: GameResult;
  /** 本人执哪一方；同屏没有 */
  me?: Color;
  /** 电脑档位 */
  level?: number;
  /** 联机对手的名字 */
  opponent?: string;
  /** 规则（没有就是自由规则）和时限 */
  rule?: Rule;
  tc?: string | null;
  /** 职业规则：Swap2 开局摆子到第几手为止（复盘不评这几手） */
  openEnd?: number;
  /** 快速匹配局 */
  rated?: boolean;
  /** 从中间某一手重新下的：不算进和电脑的战绩 */
  retry?: boolean;
  /** 棋种：没有就是五子棋 */
  game?: 'go';
  /** 围棋：路数和目标（目标 0 是完整围棋） */
  go?: GoCfg;
  /** 完整围棋：终局时点掉的死子 */
  dead?: number[];
  startedAt: number;
  endedAt: number;
}

const KEY = 'qipan.records';
const MAX = 300;

function valid(r: GameRecord): boolean {
  try {
    if (!r || typeof r.id !== 'string' || !Array.isArray(r.moves) || !r.result) return false;
    if (r.game === 'go') {
      if (!isGoCfg(r.go)) return false;
      replayGo(r.moves, r.go.size);
    } else replay(r.moves, undefined, r.rule === 'renju' ? 'renju' : 'free');
    return ['ai', 'online', 'local'].includes(r.mode);
  } catch {
    return false;
  }
}

/** 上次读出来的：存档没变就不再逐盘重放检查（几百盘时每次要几十毫秒，落子时也会读） */
let read: { raw: string | null; list: GameRecord[] } = { raw: null, list: [] };

export function listRecords(): GameRecord[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== read.raw) {
      const list = raw ? (JSON.parse(raw) as GameRecord[]) : [];
      read = { raw, list: Array.isArray(list) ? list.filter(valid).sort((a, b) => b.endedAt - a.endedAt) : [] };
    }
    return [...read.list];
  } catch {
    return [];
  }
}

export function getRecord(id: string): GameRecord | null {
  return listRecords().find((r) => r.id === id) ?? null;
}

/** 存一盘；同一个 id 再存会覆盖（悔棋后重新结束的情况） */
export function saveRecord(rec: GameRecord): void {
  const list = listRecords().filter((r) => r.id !== rec.id);
  list.unshift(rec);
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    // 满了或无痕模式：不影响下棋
  }
}

export function removeRecord(id: string): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(listRecords().filter((r) => r.id !== id)));
  } catch {
    // 同上
  }
}

export function newRecordId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/** 从本人角度的结果：胜 / 负 / 和；同屏按黑白 */
export function outcome(r: GameRecord): 'win' | 'loss' | 'draw' | 'black' | 'white' {
  if (r.result.winner === 0) return 'draw';
  if (r.me === undefined) return r.result.winner === 1 ? 'black' : 'white';
  return r.result.winner === r.me ? 'win' : 'loss';
}
