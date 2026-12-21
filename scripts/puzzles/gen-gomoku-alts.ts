// 五子棋冲四题的"其它赢法"：离线把每道题里所有同样必胜、但不是题目要的连续冲四的走法算出来，
// 连同白棋最顽强的应手一起存进 src/puzzles/gomoku-alt.json。网页里做题时照表判，不用现场深算。
//
// 用法：node scripts/puzzles/gen-gomoku-alts.ts [起 止 输出文件]   （不给就整个题库，写回 gomoku-alt.json）
// 整个题库要几分钟，可以分几段并行跑，再合并。
//
// 只算第一手（后面的手局面已经很紧，网页里用 Prover 现场算，几毫秒）。试棋子周围两格内的每个空点 m：
//   - 网页里本来就会按连续冲四判对的（judgeVcf），不用记；
//   - 否则用 Prover 深搜：白棋所有应手（含反冲四）都输，才记下 [m, 白棋最顽强的应手]；
//   - 判"不行"的再深一层复核，两次一致才算数；深一层能赢的也记下。
// 输出：{ 题号: [[m, 白棋应手], ...] }；只有 [m] 的是算到上限还没结论（ALT_MS）

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../../src/ai/engine.ts';
import { Prover, UNKNOWN, setVcfNodes } from '../../src/puzzles/prover.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const N = 15;
/** 第一手之后黑棋最多再用几手威胁（不算最后的连续冲四）；判不行的再深一层复核 */
const ROOT_DEPTH = Number(process.env.ALT_DEPTH ?? 3);
const LIMIT = Number(process.env.ALT_LIMIT ?? 3_000_000);
/** 每次搜索最多几毫秒；默认不限，特别难的题（g110、g210）用 ALT_MS=8000 */
const MS = Number(process.env.ALT_MS ?? Infinity);
/** 特别难的单道题可以按落点再拆开并行：ALT_SHARD=0/4，再把几份合起来 */
const [SHARD, SHARDS] = (process.env.ALT_SHARD ?? '0/1').split('/').map(Number);
setVcfNodes(Number(process.env.ALT_VCF ?? 20_000));

interface Raw {
  id: string;
  kind?: string;
  b: number[];
  w: number[];
  steps: number;
  line: number[];
}

const raw: Raw[] = JSON.parse(readFileSync(join(ROOT, 'src/puzzles/gomoku.json'), 'utf8'));
const [from = 0, to = raw.length, outFile = join(ROOT, 'src/puzzles/gomoku-alt.json')] = process.argv.slice(2).map((x, i) => (i < 2 ? Number(x) : x)) as [number?, number?, string?];

/** 网页里的连续冲四判法：黑棋下 m 以后，白棋被逼着挡，黑棋还能连续冲四赢（left 手内） */
function judgeVcf(e: Engine, left: number): boolean {
  if (e.fivePoints(2).length) return false;
  const f = e.fivePoints(1);
  if (!f.length || left < 1) return false;
  e.play(f[0], 2);
  const ok = e.vcfWithin(1, left);
  e.undo();
  return ok;
}

const out: Record<string, number[][]> = {};
let unknown = 0;
let deeper = 0;
let checked = 0;

function near(st: Uint8Array): number[] {
  const set = new Set<number>();
  for (let i = 0; i < st.length; i++) {
    if (!st[i]) continue;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const x = (i % N) + dx;
        const y = Math.floor(i / N) + dy;
        if (x >= 0 && y >= 0 && x < N && y < N && !st[y * N + x]) set.add(y * N + x);
      }
  }
  return [...set].sort((a, b) => a - b);
}

for (let i = from; i < Math.min(to, raw.length); i++) {
  const p = raw[i];
  if (p.kind && p.kind !== 'vcf') continue;
  const t0 = performance.now();
  const e = new Engine(15);
  e.setStones(p.b, p.w);
  const st = new Uint8Array(N * N);
  for (const x of p.b) st[x] = 1;
  for (const x of p.w) st[x] = 2;
  const found: number[][] = [];
  for (const [k, m] of near(st).entries()) {
    if (k % SHARDS !== SHARD) continue;
    if (e.fivePoints(1).includes(m)) continue;
    e.play(m, 1);
    st[m] = 1;
    // 网页本来就按连续冲四判对的，不用记
    if (!judgeVcf(e, p.steps - 1) && !e.fivePoints(2).length) {
      const threat = e.fivePoints(1).length > 0 || e.threats(1).wins > 0 || e.vcfWithin(1, 8, 20_000);
      if (threat) {
        checked++;
        let [n, w] = new Prover(e, st, LIMIT, MS).white(ROOT_DEPTH);
        if (n < 0) {
          // 复核：再深一层还是赢不了，才算真的不行；深一层能赢的也收进来
          const [n2, w2] = new Prover(e, st, LIMIT * 4, MS).white(ROOT_DEPTH + 1);
          if (n2 === UNKNOWN) {
            // 到上限还没结论：如实记下，网页里不判错，让人接着下
            unknown++;
            found.push([m]);
          }
          if (n2 >= 0) {
            deeper++;
            console.error(`  ${p.id} ${m % N},${Math.floor(m / N)}：深一层才找到赢法`);
            [n, w] = [n2, w2];
          }
        }
        if (n >= 0 && w >= 0) found.push([m, w]);
      }
    }
    e.undo();
    st[m] = 0;
  }
  if (found.length) out[p.id] = found;
  console.error(`${p.id} 冲四${p.steps}手：其它赢法 ${found.length} 个，${Math.round(performance.now() - t0)}ms`);
}
writeFileSync(outFile, JSON.stringify(out));
console.error(`完成：${Object.keys(out).length} 道题有其它赢法；深搜了 ${checked} 个落点，深一层才找到的 ${deeper} 个，算不完的 ${unknown} 个`);
