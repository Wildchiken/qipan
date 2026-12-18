// 匿名等级分（Elo）和快速匹配的配对规则。纯函数，大厅服务器和单元测试共用。

import { PROVISIONAL_GAMES, START_RATING, type TimeControl } from './protocol.ts';

export interface Rating {
  r: number;
  n: number;
}

export const newRating = (): Rating => ({ r: START_RATING, n: 0 });

/** 定级期变化大，之后逐渐稳定 */
function kFactor(n: number): number {
  if (n < PROVISIONAL_GAMES) return 48;
  if (n < 30) return 32;
  return 20;
}

/** 一盘之后的新等级分。score：a 的得分（1 赢、0.5 和、0 输） */
export function rate(a: Rating, b: Rating, score: 1 | 0.5 | 0): [Rating, Rating] {
  const ea = 1 / (1 + 10 ** ((b.r - a.r) / 400));
  const da = Math.round(kFactor(a.n) * (score - ea));
  const db = Math.round(kFactor(b.n) * (1 - score - (1 - ea)));
  return [
    { r: Math.max(100, a.r + da), n: a.n + 1 },
    { r: Math.max(100, b.r + db), n: b.n + 1 },
  ];
}

export interface Seeker {
  id: number;
  pid: string;
  tc: TimeControl | null;
  r: number;
  since: number;
}

/** 等得越久，能接受的等级分差越大：一开始 ±150，每 5 秒放宽 100，20 秒后谁都行 */
export function window(waitMs: number): number {
  if (waitMs >= 20_000) return Infinity;
  return 150 + 100 * Math.floor(waitMs / 5000);
}

/** 从等待的人里配出尽量多的对（同一时限、等级分差在双方都能接受的范围内，先来先配） */
export function pickPairs(seekers: readonly Seeker[], now: number): [Seeker, Seeker][] {
  const pairs: [Seeker, Seeker][] = [];
  const used = new Set<number>();
  const sorted = [...seekers].sort((a, b) => a.since - b.since);
  for (const a of sorted) {
    if (used.has(a.id)) continue;
    let best: Seeker | null = null;
    for (const b of sorted) {
      if (b.id === a.id || used.has(b.id) || b.tc !== a.tc || b.pid === a.pid) continue;
      const diff = Math.abs(a.r - b.r);
      if (diff > Math.max(window(now - a.since), window(now - b.since))) continue;
      if (!best || diff < Math.abs(a.r - best.r)) best = b;
    }
    if (best) {
      used.add(a.id);
      used.add(best.id);
      pairs.push([a, best]);
    }
  }
  return pairs;
}
