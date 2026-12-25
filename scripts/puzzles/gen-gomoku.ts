// 生成五子棋"连续冲四取胜"题：电脑自己和自己下，从对局里挑出这样的局面——
// 轮到的一方能靠连续冲四赢，最少要 MIN–7 手（默认 3），而且第一手只有唯一的正解。
// 进攻方统一换成黑棋（自由规则下黑白对称），题目只存局面，不存手顺。
// 用法：node scripts/puzzles/gen-gomoku.ts <盘数> <输出.json> [最少手数] [随机种子]
import { writeFileSync } from 'node:fs';
import { Engine, mulberry32 } from '../../src/ai/engine.ts';
import { LEVELS, STEADY } from '../../src/ai/levels.ts';

const GAMES = Number(process.argv[2] ?? 200);
const OUT = process.argv[3] ?? 'src/puzzles/gomoku.json';
const N = 15;
const MIN = Number(process.argv[4] ?? 3);

interface Puzzle {
  id: string;
  b: number[];
  w: number[];
  steps: number;
  /** 一条正解：黑、白、黑……最后一手成五 */
  line: number[];
}

const e = new Engine(N);
const seen = new Set<string>();
const found: Puzzle[] = [];
const rng = mulberry32(Number(process.argv[5] ?? 20261219));

function lineOf(eng: Engine, k: number): number[] {
  const line: number[] = [];
  let pushed = 0;
  for (let left = k; left > 0; left--) {
    const firsts = eng.vcfFirstMoves(1, left);
    if (!firsts.length) break;
    const m = firsts[0];
    line.push(m);
    eng.play(m, 1);
    pushed++;
    if (left === 1) break;
    const r = eng.forcedReply(1);
    if (r < 0) break;
    line.push(r);
    eng.play(r, 2);
    pushed++;
  }
  for (let i = 0; i < pushed; i++) eng.undo();
  return line;
}

for (let g = 0; g < GAMES; g++) {
  const moves: number[] = [];
  // 开局随机摆几手，让对局各不相同
  const c0 = 7 + Math.floor(rng() * 3) - 1;
  moves.push(c0 * N + 7 + Math.floor(rng() * 3) - 1);
  const lv = [LEVELS[1], LEVELS[2], LEVELS[2], STEADY];
  for (let ply = 1; ply < 120; ply++) {
    e.setPosition(moves);
    const c = (ply % 2 === 0 ? 1 : 2) as 1 | 2;
    const o = (3 - c) as 1 | 2;
    if (ply >= 9 && e.fivePoints(o).length === 0 && e.fivePoints(c).length === 0) {
      const steps = e.vcfSteps(c, 7, 120_000);
      if (steps >= MIN) {
        const b: number[] = [];
        const w: number[] = [];
        moves.forEach((m, n) => ((n % 2 === 0) === (c === 1) ? b : w).push(m));
        const key = [...b].sort((x, y) => x - y).join(',') + '|' + [...w].sort((x, y) => x - y).join(',');
        if (!seen.has(key)) {
          seen.add(key);
          e.setStones(b, w);
          const firsts = e.vcfFirstMoves(1, steps, 120_000);
          if (firsts.length === 1) {
            const line = lineOf(e, steps);
            found.push({ id: '', b, w, steps, line });
          }
        }
      }
    }
    e.setPosition(moves);
    const m = e.choose(c, lv[Math.floor(rng() * lv.length)], rng);
    if (m < 0) break;
    moves.push(m);
    // 有人成五就停
    const last = moves[moves.length - 1];
    const x = last % N;
    const y = Math.floor(last / N);
    const mine = new Set(moves.filter((_, n) => n % 2 === (moves.length - 1) % 2));
    let five = false;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      let cnt = 1;
      for (let s = 1; s < 5 && mine.has((y + dy * s) * N + x + dx * s) && x + dx * s >= 0 && x + dx * s < N; s++) cnt++;
      for (let s = 1; s < 5 && mine.has((y - dy * s) * N + x - dx * s) && x - dx * s >= 0 && x - dx * s < N; s++) cnt++;
      if (cnt >= 5) five = true;
    }
    if (five) break;
  }
  if (g % 20 === 19) console.error(`${g + 1} 盘，找到 ${found.length} 题`);
}

const byStep: Record<number, number> = {};
for (const p of found) byStep[p.steps] = (byStep[p.steps] ?? 0) + 1;
console.error('按步数：', byStep);
writeFileSync(OUT, JSON.stringify(found));
