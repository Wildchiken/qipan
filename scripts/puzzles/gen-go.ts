// 生成吃子题：电脑自己和自己下吃子围棋（9 路），从对局里挑出这样的局面——
// 轮到的一方能在 2–5 手之内提掉对方某块棋，第一手只有唯一的正解，对方怎么应都逃不掉。
// 进攻方统一换成黑棋。用法：node scripts/puzzles/gen-go.ts <盘数> <输出.json> [随机种子]
import { writeFileSync } from 'node:fs';
import { mulberry32 } from '../../src/ai/engine.ts';
import { chooseGoMove, type GoLevel } from '../../src/go/ai.ts';
import { allGroups, cloneGo, newGo, playGo, type GoState } from '../../src/go/rules.ts';
import { bestDefense, captureFirstMoves, captureSteps, verifyStrict } from '../../src/go/capture-search.ts';

const GAMES = Number(process.argv[2] ?? 100);
const OUT = process.argv[3] ?? 'src/puzzles/go.json';
const SIZE = 9;
const rng = mulberry32(Number(process.argv[4] ?? 91219));

interface Puzzle {
  id: string;
  size: number;
  b: number[];
  w: number[];
  /** 要吃掉的那块棋里的一颗子 */
  target: number;
  /** 那块棋有几颗子 */
  count: number;
  steps: number;
  line: number[];
}

const seen = new Set<string>();
const found: Puzzle[] = [];

function solutionLine(s0: GoState, t: number, n: number): number[] {
  const s = cloneGo(s0);
  const line: number[] = [];
  for (let left = n; left > 0; left--) {
    const m = captureFirstMoves(s, t, left)[0];
    if (m === undefined) break;
    line.push(m);
    playGo(s, m);
    if (s.board[t] === 0) break;
    const d = bestDefense(s, t, left - 1);
    if (d < 0) {
      s.toMove = (3 - s.toMove) as 1 | 2;
      continue;
    }
    line.push(d);
    playGo(s, d);
  }
  return line;
}

for (let g = 0; g < GAMES; g++) {
  const s = newGo(SIZE);
  // 同一盘里同一块棋只出一次题（它最早能被吃的那一刻）
  const used = new Set<string>();
  for (let ply = 0; ply < 60; ply++) {
    let stones = 0;
    for (let i = 0; i < SIZE * SIZE; i++) if (s.board[i]) stones++;
    if (ply >= 6 && stones <= 32) {
      const c = s.toMove;
      const o = 3 - c;
      for (const grp of allGroups(s.board, SIZE)) {
        if (grp.color !== o || grp.libs.length > 3) continue;
        const t = grp.stones[0];
        const gk = [...grp.stones].sort((x, y) => x - y)[0] + ':' + grp.color;
        if (used.has(gk)) continue;
        const n = captureSteps(s, t, 5, 60_000);
        if (n < 2) continue;
        const firsts = captureFirstMoves(s, t, n, 60_000);
        if (firsts.length !== 1) continue;
        used.add(gk);
        if (!verifyStrict(s, t, n, firsts[0])) continue;
        // 进攻方统一成黑
        const b: number[] = [];
        const w: number[] = [];
        for (let i = 0; i < SIZE * SIZE; i++) {
          if (!s.board[i]) continue;
          (s.board[i] === c ? b : w).push(i);
        }
        const key = b.join(',') + '|' + w.join(',') + '|' + t;
        if (seen.has(key)) continue;
        seen.add(key);
        const norm = newGo(SIZE);
        for (const i of b) norm.board[i] = 1;
        for (const i of w) norm.board[i] = 2;
        norm.toMove = 1;
        found.push({ id: '', size: SIZE, b, w, target: t, count: grp.stones.length, steps: n, line: solutionLine(norm, t, n) });
      }
    }
    const lv = ([1, 2, 2, 3] as GoLevel[])[Math.floor(rng() * 4)];
    const m = chooseGoMove(s, 99, lv, rng);
    if (m < 0) break;
    playGo(s, m);
  }
  if (g % 10 === 9) {
    console.error(`${g + 1} 盘，找到 ${found.length} 题`);
    writeFileSync(OUT, JSON.stringify(found));
  }
}
const byStep: Record<string, number> = {};
for (const p of found) byStep[`${p.steps}手/${p.count}子`] = (byStep[`${p.steps}手/${p.count}子`] ?? 0) + 1;
console.error('分布：', byStep);
writeFileSync(OUT, JSON.stringify(found));
