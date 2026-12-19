// 把生成器挑出来的题排成一条从易到难的阶梯，写进 src/puzzles/<棋种>.json。
//
// 1. 每道题量难度（difficulty.ts）。
// 2. 主题型（冲四 / 吃子）在难度上均匀地挑：把分数从低到高切成若干段，每段挑差不多的题数，
//    这样整条阶梯每一章都比上一章难一点，而不是一大堆题挤在同一个难度上。
//    已经在题库里的题优先留下（题号不变，玩家解过的记录还在）。
// 3. 第二种题型（防守 / 逃子）同样挑好，从第二章起按自己的难度插进去。
// 4. 合并后按位置排好；新题接着已有的题号往下编。
//
// 用法：node scripts/puzzles/ladder.ts gomoku <新冲四题.json,...> <防守题.json,...>
//       node scripts/puzzles/ladder.ts go <新吃子题.json,...|-> <逃子题.json,...>
import { readFileSync, writeFileSync } from 'node:fs';
import { defendDifficulty, escapeDifficulty, goDifficulty, gomokuDifficulty, score } from './difficulty.ts';

type Game = 'gomoku' | 'go';
interface Raw {
  id: string;
  kind?: string;
  b: number[];
  w: number[];
  steps: number;
  line: number[];
  size?: number;
  target?: number;
  count?: number;
  decoys?: number;
}

const game = process.argv[2] as Game;
const readMany = (arg?: string): Raw[] => (!arg || arg === '-' ? [] : arg.split(',').flatMap((f) => JSON.parse(readFileSync(f, 'utf8')) as Raw[]));
const FILE = `src/puzzles/${game}.json`;
const existing = JSON.parse(readFileSync(FILE, 'utf8')) as Raw[];
const mainKind = game === 'gomoku' ? 'vcf' : 'capture';
const sideKind = game === 'gomoku' ? 'defend' : 'escape';
const freshMain = readMany(process.argv[3]);
const freshSide = readMany(process.argv[4]);

const MAIN = Number(process.env.MAIN ?? 160);
const SIDE = Number(process.env.SIDE ?? 50);
const MAX_STONES = game === 'gomoku' ? 48 : 30;
/** 第二种题型从阶梯的哪里开始出现（第一章先只练一种） */
const SIDE_FROM = 0.08;

const sim = (a: Raw, b: Raw) => {
  if (a.target !== undefined && b.target !== undefined && a.target !== b.target) return 0;
  const A = new Set([...a.b.map((x) => x * 2), ...a.w.map((x) => x * 2 + 1)]);
  const B = [...b.b.map((x) => x * 2), ...b.w.map((x) => x * 2 + 1)];
  const inter = B.filter((x) => A.has(x)).length;
  return inter / Math.max(1, Math.min(A.size, B.length));
};

function measure(p: Raw): number {
  const k = p.kind ?? mainKind;
  const d =
    k === 'defend'
      ? defendDifficulty(p as never)
      : k === 'escape'
        ? escapeDifficulty(p as never)
        : game === 'gomoku'
          ? gomokuDifficulty(p as never)
          : goDifficulty({ size: 9, ...p } as never);
  return score(d, game, k);
}

/** 在难度上均匀地挑 n 道题：分数切成 bins 段，轮流从每段拿；已有的题、子少的题先拿 */
function spread(pool: (Raw & { s: number; old: boolean })[], n: number, bins = 16): (Raw & { s: number })[] {
  if (!pool.length) return [];
  const lo = Math.min(...pool.map((p) => p.s));
  const hi = Math.max(...pool.map((p) => p.s));
  const buckets: (typeof pool)[] = Array.from({ length: bins }, () => []);
  for (const p of pool) buckets[Math.min(bins - 1, Math.floor(((p.s - lo) / Math.max(1e-9, hi - lo)) * bins))].push(p);
  for (const b of buckets) b.sort((x, y) => Number(y.old) - Number(x.old) || x.b.length + x.w.length - (y.b.length + y.w.length));
  const picked: (typeof pool)[number][] = [];
  for (let round = 0; picked.length < n && buckets.some((b) => b.length); round++) {
    for (const b of buckets) {
      if (picked.length >= n) break;
      while (b.length) {
        const p = b.shift()!;
        if (picked.some((q) => sim(p, q) > 0.8)) continue;
        picked.push(p);
        break;
      }
    }
  }
  return picked.sort((a, b) => a.s - b.s);
}

const key = (p: Raw) => [...p.b].sort((x, y) => x - y).join(',') + '|' + [...p.w].sort((x, y) => x - y).join(',') + '|' + (p.target ?? '');
const seen = new Set(existing.map(key));
const fresh = (list: Raw[]) =>
  list.filter((p) => {
    const k = key(p);
    if (seen.has(k) || p.b.length + p.w.length > MAX_STONES) return false;
    seen.add(k);
    return true;
  });

const mainPool = [...existing.filter((p) => (p.kind ?? mainKind) === mainKind).map((p) => ({ ...p, old: true })), ...fresh(freshMain).map((p) => ({ ...p, old: false }))].map((p) => ({ ...p, s: measure(p) }));
const sidePool = [...existing.filter((p) => p.kind === sideKind).map((p) => ({ ...p, old: true })), ...fresh(freshSide).map((p) => ({ ...p, kind: sideKind, old: false }))].map((p) => ({ ...p, s: measure(p) }));

const main = spread(mainPool, MAIN);
const side = spread(sidePool, SIDE);
const placed = [
  ...main.map((p, i) => ({ p, at: (i + 0.5) / main.length })),
  ...side.map((p, i) => ({ p, at: SIDE_FROM + (1 - SIDE_FROM) * ((i + 0.5) / side.length) })),
].sort((a, b) => a.at - b.at);

const prefix = game === 'gomoku' ? 'g' : 'c';
let next = Math.max(0, ...existing.map((p) => Number(p.id.slice(1)) || 0)) + 1;
const out = placed.map(({ p }) => {
  const { s: _s, old: _o, ...rest } = p as Raw & { s: number; old?: boolean };
  const id = rest.id && (p as { old?: boolean }).old ? rest.id : `${prefix}${next++}`;
  const o: Raw = { ...rest, id };
  if ((o.kind ?? mainKind) === mainKind) delete o.kind;
  return o;
});
writeFileSync(FILE, JSON.stringify(out));

const scores = placed.map(({ p }) => p.s);
console.error(`${game}：主题型 候选 ${mainPool.length} 选 ${main.length}；${sideKind} 候选 ${sidePool.length} 选 ${side.length}；共 ${out.length} 题，${Math.ceil(out.length / 10)} 章`);
for (let c = 0; c * 10 < out.length; c++) {
  const ch = placed.slice(c * 10, c * 10 + 10);
  const m = ch.filter((x) => (x.p.kind ?? mainKind) === mainKind).map((x) => x.p.s);
  const sd = ch.filter((x) => x.p.kind === sideKind).map((x) => x.p.s);
  console.error(`  第 ${String(c + 1).padStart(2)} 章  ${mainKind} ${m.map((x) => x.toFixed(1)).join(' ')}  |  ${sideKind} ${sd.map((x) => x.toFixed(1)).join(' ')}`);
}
void scores;
