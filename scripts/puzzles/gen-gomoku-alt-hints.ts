// 给 gomoku-alt.json 补第二手的提示：第一手走了别的赢法、白棋应完以后，网页限时不一定搜得出下一手，
// 离线深搜出来，记成 [m, 白棋应手, 黑棋下一手]。同时复核：离线说能赢，从黑棋这边重搜也必须能赢。
//
// 用法：node scripts/puzzles/gen-gomoku-alt-hints.ts 输入表 题号 输出文件

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../../src/ai/engine.ts';
import { Prover, UNKNOWN, setVcfNodes } from '../../src/puzzles/prover.ts';
import { PuzzleSession } from '../../src/puzzles/session.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const [tableFile, id, outFile] = process.argv.slice(2);
const table = JSON.parse(readFileSync(tableFile, 'utf8')) as Record<string, number[][]>;
const p = JSON.parse(readFileSync(join(ROOT, 'src/puzzles/gomoku.json'), 'utf8')).find((x: { id: string }) => x.id === id);
setVcfNodes(20_000);
/** 每次搜索最多几毫秒 */
const MS = 6_000;
const out: number[][] = [];
let added = 0;
let bad = 0;
for (const [m, w0] of table[id] ?? []) {
  if (w0 === undefined) {
    out.push([m]);
    continue;
  }
  let w = w0;
  // 白棋怎么应都输，但别应在离所有棋子都很远的角落里：重挑一手碍事的
  const far = ![...p.b, ...p.w, m].some((i: number) => Math.max(Math.abs((i % 15) - (w % 15)), Math.abs(Math.floor(i / 15) - Math.floor(w / 15))) <= 2);
  if (far) {
    const e = new Engine(15);
    e.setStones([...p.b, m], p.w);
    const st = new Uint8Array(225);
    for (const i of [...p.b, m]) st[i] = 1;
    for (const i of p.w) st[i] = 2;
    for (let d = 1; d <= 4; d++) {
      const [n, r] = new Prover(e, st, 12_000_000, MS).white(d);
      if (n >= 0 && r >= 0) {
        w = r;
        break;
      }
    }
  }
  const s = new PuzzleSession({ ...p, game: 'gomoku', size: 15, kind: 'vcf', moves: p.steps, alt: [[m, w]] });
  s.play(m);
  const e = new Engine(15);
  e.setStones([...p.b, m], [...p.w, w]);
  let r = -1;
  let capped = false;
  // 先浅后深：浅的找到就行
  for (let d = 2; d <= 4 && r < 0; d++) {
    const [n, x] = new Prover(e, s.stones(), 12_000_000, MS).black(d);
    r = x;
    if (n === UNKNOWN) capped = true;
  }
  if (r < 0 && capped) {
    // 到时间没算完：不带提示，网页里现场算
    out.push([m, w]);
  } else if (r < 0) {
    bad++;
    console.log(`对不上：${id} ${m} ${w}`);
  } else {
    added++;
    out.push([m, w, r]);
  }
}
writeFileSync(outFile, JSON.stringify(out));
console.log(`${id}：${out.length} 个赢法，补提示 ${added}，对不上 ${bad}`);
