// 校准复盘分析：两档电脑互下几盘，逐手分析，打印分数分布、标注和用时。
// 用法：node scripts/analyze-calib.ts 4 2 4   （4 档对 2 档下 4 盘）

import { Engine, mulberry32 } from '../src/ai/engine.ts';
import { levelConfig } from '../src/ai/levels.ts';
import { analyzeGame } from '../src/ai/analysis.ts';
import { SIZE, colorOfMove, coordName, replay, toIndex } from '../src/game/rules.ts';

const [a = 4, b = 2, games = 3, seed = 7] = process.argv.slice(2).map(Number);
const rng = mulberry32(seed);
const engine = new Engine(SIZE);

for (let g = 0; g < games; g++) {
  const bl = g % 2 === 0 ? a : b;
  const wl = g % 2 === 0 ? b : a;
  const moves = [toIndex(7, 7)];
  while (moves.length < 3) {
    const m = toIndex(5 + Math.floor(rng() * 5), 5 + Math.floor(rng() * 5));
    if (!moves.includes(m)) moves.push(m);
  }
  let result = replay(moves).result;
  while (!result) {
    const c = colorOfMove(moves.length);
    engine.setPosition(moves);
    moves.push(engine.choose(c, levelConfig(c === 1 ? bl : wl), rng));
    result = replay(moves).result;
  }
  const t0 = performance.now();
  const an = analyzeGame(moves);
  const ms = performance.now() - t0;
  console.log(`\n第 ${g + 1} 盘 黑=${bl} 白=${wl} ${moves.length} 手 ${result.winner === 1 ? '黑胜' : result.winner === 2 ? '白胜' : '和'}，分析 ${(ms / 1000).toFixed(1)}s`);
  console.log(an.notes.map((n) => `${n.n + 1}${coordName(moves[n.n])}:${Math.round(n.black * 100)}${n.tag ? '[' + n.tag + ' ' + n.why + ' 荐' + coordName(n.best) + ']' : ''}`).join(' '));
}
