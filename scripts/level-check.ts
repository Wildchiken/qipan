import { levelConfig } from '../src/ai/levels.ts';
import { SIZE, legalFor, replay, type Rule } from '../src/game/rules.ts';
import { Engine, F_FIVE, F_WIN, F_43, F_33, F_FOUR, mulberry32 } from '../src/ai/engine.ts';
// 用四种水平的模拟玩家和五子棋每一档下，量难度合不合适。模拟玩家会看漏、会走神，和电脑的选点方法无关。
// 用法：node scripts/level-check.ts [每格盘数，默认 60] [只量哪种玩家，可以四个同时开] [renju 按职业规则]（宗师每格只下 6 盘，慢）
//
// 看得见的概率：own5 自己能连五；b4 挡冲四；b3 挡活三；my43 自己的双杀；op43 对方的双杀点；vcf 算连续冲四的深度；noise 选点的随意程度
const P = {
  第一次玩: { own5: .93, b4: .75, b3: .3, win: .8, my43: .1, op43: 0, vcf: 0, def: .35, noise: 1.1 },
  偶尔玩: { own5: .99, b4: .95, b3: .75, win: .93, my43: .4, op43: .15, vcf: 0, def: .6, noise: .6 },
  常玩: { own5: 1, b4: .99, b3: .94, win: .98, my43: .8, op43: .55, vcf: 3, def: .8, noise: .35 },
  熟手: { own5: 1, b4: 1, b3: .99, win: 1, my43: .97, op43: .9, vcf: 8, def: .9, noise: .15 },
} as const;
type Who = keyof typeof P;
function human(e: any, moves: number[], who: Who, rng: () => number): number {
  const p = P[who], c = (moves.length % 2 === 0 ? 1 : 2) as 1 | 2, o = (3 - c) as 1 | 2;
  if (!moves.length) return 112;
  e.setPosition(moves, rule);
  const now = replay(moves, SIZE, rule).board;
  const see = (x: number) => rng() < x, taken = new Set(moves);
  const pts: number[] = [];
  for (let i = 0; i < 225; i++) if (!taken.has(i) && legalFor(now, i, c, rule) && moves.some((m) => Math.max(Math.abs((m % 15) - (i % 15)), Math.abs(((m / 15) | 0) - ((i / 15) | 0))) <= 2)) pts.push(i);
  const f = (i: number, k: 1 | 2) => e.flagsAt(i, k) as number;
  const g = (i: number, k: number) => e.pbase[k - 1][e.pad(i)] as number;
  const sc = (i: number) => (g(i, c) + p.def * g(i, o) + 8) * Math.exp((rng() - .5) * 2 * p.noise);
  const pick = (l: number[]) => l.map((i) => [sc(i), i]).sort((a, b) => b[0] - a[0])[0][1];
  let l = pts.filter((i) => f(i, c) & F_FIVE); if (l.length && see(p.own5)) return pick(l);
  l = pts.filter((i) => f(i, o) & F_FIVE); if (l.length && see(p.b4)) return pick(l);
  l = pts.filter((i) => f(i, c) & F_WIN); if (l.length && see(p.win)) return pick(l);
  if (p.vcf) { const v = e.findVcf(c, p.vcf, 3000); if (v >= 0 && see(p.my43)) return v; }
  const threat = pts.filter((i) => f(i, o) & F_WIN);
  if (threat.length && see(p.b3)) { const d = threat.length > 1 ? pts.filter((i) => f(i, o) & (F_WIN | F_FOUR)) : threat; return pick(d); }
  if (!threat.length) {
    l = pts.filter((i) => f(i, c) & (F_43 | F_33)); if (l.length && see(p.my43)) return pick(l);
    l = pts.filter((i) => f(i, o) & (F_43 | F_33)); if (l.length && see(p.op43)) return pick(l);
  }
  // 低手不太懂冲四会浪费，高手不乱冲
  return pick(pts);
}

const rule: Rule = process.argv[4] === 'renju' ? 'renju' : 'free';
const games = Number(process.argv[2]) || 60;
const rng = mulberry32(20261225);
const engine = new Engine(15);
const eyes = new Engine(15);
console.log('玩家赢的比例（双方轮流执黑）\n| | 1 档 | 2 档 | 3 档 | 4 档 | 5 档 | 6 档 |\n|---|---|---|---|---|---|---|');
for (const who of Object.keys(P) as Who[]) {
  if (process.argv[3] && who !== process.argv[3]) continue;
  const row: string[] = [];
  for (let level = 1; level <= 6; level++) {
    const n = level === 6 ? 6 : games;
    let won = 0;
    for (let k = 0; k < n; k++) {
      const moves: number[] = [];
      let r = replay(moves, SIZE, rule).result;
      while (!r) {
        if (moves.length % 2 === k % 2) moves.push(human(eyes, moves, who, rng));
        else {
          engine.setPosition(moves, rule);
          moves.push(engine.choose((moves.length % 2) + 1 as 1 | 2, levelConfig(level), rng));
        }
        r = replay(moves, SIZE, rule).result;
      }
      if (r.winner === (k % 2) + 1) won++;
    }
    row.push(`${Math.round((won / n) * 100)}%`);
  }
  console.log(`| ${who} | ${row.join(' | ')} |`);
}
