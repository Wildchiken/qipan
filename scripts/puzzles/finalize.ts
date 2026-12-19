// 从生成器的输出里挑题、编号，写进 src/puzzles/。
// 挑法：同一难度里子越少越好（局面干净）；和已选的题子的位置重合八成以上的算重复，不要。
// 用法：node scripts/puzzles/finalize.ts gomoku <生成结果.json> [每档上限]
//       node scripts/puzzles/finalize.ts go <生成结果.json> [每档上限]
import { readFileSync, writeFileSync } from 'node:fs';
import { levelOf, type PuzzleGame } from '../../src/puzzles/data.ts';

const game = process.argv[2] as PuzzleGame;
const raw = JSON.parse(readFileSync(process.argv[3], 'utf8')) as { b: number[]; w: number[]; steps: number; count?: number }[];
const CAP = Number(process.argv[4] ?? 60);
const MAX_STONES = game === 'gomoku' ? 48 : 30;

const sim = (a: { b: number[]; w: number[] }, b: { b: number[]; w: number[] }) => {
  const A = new Set([...a.b.map((x) => x * 2), ...a.w.map((x) => x * 2 + 1)]);
  const B = [...b.b.map((x) => x * 2), ...b.w.map((x) => x * 2 + 1)];
  const inter = B.filter((x) => A.has(x)).length;
  return inter / Math.max(1, Math.min(A.size, B.length));
};

const out: Record<string, unknown>[] = [];
const prefix = game === 'gomoku' ? 'g' : 'c';
let id = 1;
for (const lv of [1, 2, 3]) {
  const pool = raw
    .filter((p) => levelOf(game, p.steps) === lv && p.b.length + p.w.length <= MAX_STONES)
    // 吃子题：吃一颗子的题少要一些，多吃几颗的更有意思
    .sort((x, y) => x.b.length + x.w.length - (y.b.length + y.w.length) + (game === 'go' ? ((x.count ?? 1) === 1 ? 6 : 0) - ((y.count ?? 1) === 1 ? 6 : 0) : 0));
  const picked: typeof raw = [];
  for (const p of pool) {
    if (picked.length >= CAP) break;
    if (picked.some((q) => sim(p, q) > 0.8)) continue;
    picked.push(p);
  }
  for (const p of picked) out.push({ ...p, id: `${prefix}${id++}` });
  console.error(`难度 ${lv}：候选 ${pool.length}，选 ${picked.length}`);
}
writeFileSync(`src/puzzles/${game}.json`, JSON.stringify(out));
