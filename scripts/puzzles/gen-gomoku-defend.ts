// 生成五子棋"防守题"：对方已经有连续冲四的杀法，你只有一个点能把它整个化解。
// 电脑自己和自己下，挑出这样的局面：轮到的一方自己没有四可冲（免得靠反冲四蒙混），
// 对方有 2–6 手的连续冲四，而全盘只有一个点下下去之后，对方再也冲不出杀来。
// 防守方统一换成黑棋（自由规则下黑白对称）。
// 用法：node scripts/puzzles/gen-gomoku-defend.ts <盘数> <输出.json> [随机种子]
import { writeFileSync } from 'node:fs';
import { Engine, F_FOUR, mulberry32 } from '../../src/ai/engine.ts';
import { LEVELS, STEADY } from '../../src/ai/levels.ts';

const GAMES = Number(process.argv[2] ?? 200);
const OUT = process.argv[3] ?? 'defend.json';
const N = 15;
const rng = mulberry32(Number(process.argv[4] ?? 7319));
/** 判断"对方还有没有杀"时看多少手 */
const DEEP = 10;

export interface DefendRaw {
  id: string;
  kind: 'defend';
  b: number[];
  w: number[];
  /** 对方（白）原本几手能连续冲四赢 */
  steps: number;
  /** line[0] 是唯一的防守点；后面是不挡时白棋的杀法（讲解用） */
  line: number[];
  /** 看起来能挡（在白棋冲四线上）但挡不住的点有几个 */
  decoys: number;
}

const e = new Engine(N);
const seen = new Set<string>();
const found: DefendRaw[] = [];

function whiteLine(eng: Engine, k: number): number[] {
  const line: number[] = [];
  let pushed = 0;
  for (let left = k; left > 0; left--) {
    const m = eng.vcfFirstMoves(2, left)[0];
    if (m === undefined) break;
    line.push(m);
    eng.play(m, 2);
    pushed++;
    if (left === 1) break;
    const r = eng.forcedReply(2);
    if (r < 0) break;
    line.push(r);
    eng.play(r, 1);
    pushed++;
  }
  for (let i = 0; i < pushed; i++) eng.undo();
  return line;
}

function madeFive(moves: number[]): boolean {
  const last = moves[moves.length - 1];
  const x = last % N;
  const y = Math.floor(last / N);
  const mine = new Set(moves.filter((_, n) => n % 2 === (moves.length - 1) % 2));
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
    let cnt = 1;
    for (let s = 1; s < 5 && x + dx * s >= 0 && x + dx * s < N && mine.has((y + dy * s) * N + x + dx * s); s++) cnt++;
    for (let s = 1; s < 5 && x - dx * s >= 0 && x - dx * s < N && mine.has((y - dy * s) * N + x - dx * s); s++) cnt++;
    if (cnt >= 5) return true;
  }
  return false;
}

for (let g = 0; g < GAMES; g++) {
  const moves: number[] = [];
  const c0 = 7 + Math.floor(rng() * 3) - 1;
  moves.push(c0 * N + 7 + Math.floor(rng() * 3) - 1);
  const lv = [LEVELS[1], LEVELS[2], LEVELS[2], STEADY];
  for (let ply = 1; ply < 120; ply++) {
    const c = (ply % 2 === 0 ? 1 : 2) as 1 | 2;
    if (ply >= 9) {
      // 换成"防守方是黑"的局面再判断
      const b: number[] = [];
      const w: number[] = [];
      moves.forEach((m, n) => ((n % 2 === 0) === (c === 1) ? b : w).push(m));
      const key = [...b].sort((x, y) => x - y).join(',') + '|' + [...w].sort((x, y) => x - y).join(',');
      e.setStones(b, w);
      if (!seen.has(key) && !e.fivePoints(1).length && !e.fivePoints(2).length) {
        let ownFour = false;
        for (let i = 0; i < N * N && !ownFour; i++) if (!b.includes(i) && !w.includes(i) && e.flagsAt(i, 1) & F_FOUR) ownFour = true;
        const threat = ownFour ? -1 : e.vcfSteps(2, 6, 120_000);
        if (threat >= 2) {
          seen.add(key);
          const taken = new Set([...b, ...w]);
          const saves: number[] = [];
          let decoys = 0;
          for (let i = 0; i < N * N && saves.length < 2; i++) {
            if (taken.has(i)) continue;
            e.play(i, 1);
            const still = e.vcfWithin(2, DEEP, 200_000);
            e.undo();
            if (!still) saves.push(i);
            else if (e.flagsAt(i, 2) & F_FOUR) decoys++;
          }
          if (saves.length === 1) {
            const line = [saves[0], ...whiteLine(e, threat)];
            found.push({ id: '', kind: 'defend', b, w, steps: threat, line, decoys });
          }
        }
      }
    }
    e.setPosition(moves);
    const m = e.choose(c, lv[Math.floor(rng() * lv.length)], rng);
    if (m < 0) break;
    moves.push(m);
    if (madeFive(moves)) break;
  }
  if (g % 10 === 9) {
    console.error(`${g + 1} 盘，找到 ${found.length} 题`);
    writeFileSync(OUT, JSON.stringify(found));
  }
}

const by: Record<number, number> = {};
for (const p of found) by[p.steps] = (by[p.steps] ?? 0) + 1;
console.error('白棋几手杀：', by);
writeFileSync(OUT, JSON.stringify(found));
