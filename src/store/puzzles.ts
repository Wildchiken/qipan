// 做题进度：解开过哪些题、每日一题哪几天做出来了。只存在这台设备上。

import { readJSON, writeJSON } from '../modes/types.ts';
import { addDays, dayKey } from '../puzzles/data.ts';

const KEY = 'qipan.puzzles';

interface Progress {
  /** 题号 → 第一次解开的时间 */
  solved: Record<string, number>;
  /** 错题本：题号 → 最近一次做错的时间 */
  missed: Record<string, number>;
  /** 每日一题做出来的日子（本地日期） */
  days: string[];
}

function load(): Progress {
  const p = readJSON<Progress>(KEY);
  const map = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, number>) : {});
  return { solved: map(p?.solved), missed: map(p?.missed), days: Array.isArray(p?.days) ? p.days.filter((d) => typeof d === 'string') : [] };
}

export function isSolved(id: string): boolean {
  return id in load().solved;
}

export function solvedIds(): Set<string> {
  return new Set(Object.keys(load().solved));
}

/** 记一道题解开了；是今天的每日一题就记上今天 */
export function markSolved(id: string, daily: boolean): void {
  const p = load();
  if (!(id in p.solved)) p.solved[id] = Date.now();
  const today = dayKey();
  if (daily && !p.days.includes(today)) p.days = [...p.days, today].slice(-400);
  writeJSON(KEY, p);
}

/** 做错了、看了答案：记进错题本 */
export function markMissed(id: string): void {
  const p = load();
  p.missed[id] = Date.now();
  writeJSON(KEY, p);
}

/** 一次就做对了：移出错题本 */
export function clearMissed(id: string): void {
  const p = load();
  if (!(id in p.missed)) return;
  delete p.missed[id];
  writeJSON(KEY, p);
}

/** 错题本里的题号，错得最早的排前面（刚又错了的排到最后） */
export function missedIds(): string[] {
  return Object.entries(load().missed)
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id);
}

export function dailyDone(key = dayKey()): boolean {
  return load().days.includes(key);
}

/** 连续几天做出了每日一题：今天还没做不算断，从昨天往回数 */
export function streak(today = dayKey()): number {
  const days = new Set(load().days);
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

/** 最近 7 天（含今天）每天做没做 */
export function lastWeek(today = dayKey()): { key: string; done: boolean }[] {
  const days = new Set(load().days);
  return Array.from({ length: 7 }, (_, i) => {
    const key = addDays(today, i - 6);
    return { key, done: days.has(key) };
  });
}
