// 让两个档位互相下，检查难度是否确实一档比一档强。
// 用法：node scripts/selfplay.ts 5 3 8   （5 档对 3 档下 8 盘，双方轮流执黑）
//       node scripts/selfplay.ts 5 3 8 1 renju   （第四个是随机种子，第五个写 renju 就按职业规则下）

import { Engine, mulberry32 } from '../src/ai/engine.ts';
import { levelConfig } from '../src/ai/levels.ts';
import { SIZE, colorOfMove, legalFor, replay, toIndex, type Rule } from '../src/game/rules.ts';

const [a = 5, b = 3, games = 6, seed = 1] = process.argv.slice(2, 6).map(Number);
const rule: Rule = process.argv[6] === 'renju' ? 'renju' : 'free';
const rng = mulberry32(seed);
const engine = new Engine(SIZE);
const stats = {
  [a]: { wins: 0, ms: 0, moves: 0, maxMs: 0 },
  [b]: { wins: 0, ms: 0, moves: 0, maxMs: 0 },
} as Record<number, { wins: number; ms: number; moves: number; maxMs: number }>;
let draws = 0;

for (let g = 0; g < games; g++) {
  const blackLevel = g % 2 === 0 ? a : b;
  const whiteLevel = g % 2 === 0 ? b : a;
  // 随机开局三手，让每盘不一样
  const moves = [toIndex(7, 7)];
  while (moves.length < 3) {
    const m = toIndex(5 + Math.floor(rng() * 5), 5 + Math.floor(rng() * 5));
    if (!moves.includes(m)) moves.push(m);
  }
  let result = replay(moves, SIZE, rule).result;
  while (!result) {
    const c = colorOfMove(moves.length);
    const level = c === 1 ? blackLevel : whiteLevel;
    engine.setPosition(moves, rule);
    const t0 = performance.now();
    const m = engine.choose(c, levelConfig(level), rng);
    const ms = performance.now() - t0;
    const s = stats[level];
    s.ms += ms;
    s.moves++;
    s.maxMs = Math.max(s.maxMs, ms);
    if (!legalFor(replay(moves, SIZE, rule).board, m, c, rule)) throw new Error('下了禁手');
    moves.push(m);
    result = replay(moves, SIZE, rule).result;
  }
  const winnerLevel = result.winner === 1 ? blackLevel : result.winner === 2 ? whiteLevel : 0;
  if (winnerLevel) stats[winnerLevel].wins++;
  else draws++;
  console.log(
    `第 ${g + 1} 盘：黑=${blackLevel} 档，白=${whiteLevel} 档，${moves.length} 手，` +
      (winnerLevel ? `${winnerLevel} 档（${result.winner === 1 ? '黑' : '白'}）胜` : '和棋'),
  );
}

for (const level of [a, b]) {
  const s = stats[level];
  console.log(
    `${level} 档：赢 ${s.wins} 盘，平均每步 ${(s.ms / Math.max(1, s.moves)).toFixed(0)} ms，最慢 ${s.maxMs.toFixed(0)} ms`,
  );
}
console.log(`和棋 ${draws} 盘`);
