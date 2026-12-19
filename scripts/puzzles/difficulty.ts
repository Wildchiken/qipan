// 给题目量"真实难度"：手数只是一部分，更要紧的是每一步有多少个看起来能下的点要排除。
// 五子棋：每一手能冲四的点都算候选；把所有冲四都试一遍、一直试到规定手数，这棵树有多大，就是人要读多少。
// 吃子题：进攻方每一手可选的点（气、气的气）、防守方每一手的应法，同样数整棵树。
// 另外记几样：第一手正解在"最显眼"的排序里排第几、正解是不是贴着上一手、局面有几颗子。
// 用法：node scripts/puzzles/difficulty.ts [gomoku|go] [输出.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { Engine } from '../../src/ai/engine.ts';
import { cloneGo, groupAt, isLegal, neighbors, newGo, playGo, type GoState } from '../../src/go/rules.ts';

export interface Difficulty {
  id: string;
  steps: number;
  stones: number;
  /** 第一手可选的点（冲四 / 进攻候选） */
  first: number;
  /** 正解路线上，每一手平均有几个可选点 */
  avgChoices: number;
  /** 把所有可选点都试遍的树有多大（封顶） */
  tree: number;
  /** 第一手正解在显眼程度排序里排第几（0 = 最显眼） */
  rank: number;
  /** 正解里有几手离上一手（自己的）超过 2 格：要跳着看 */
  jumps: number;
  /** 吃子题：第一手是不是直接紧气（不是就是枷、扑之类的手筋） */
  direct?: boolean;
  count?: number;
  score: number;
}

const CAP = 400_000;

// ---------- 五子棋 ----------

// 引擎里这几个是私有的，量难度要直接用
type Eng = Pick<Engine, 'setStones' | 'play' | 'flagsAt'> & {
  vcfCandidates(c: number): number[];
  place(p: number, c: number): void;
  unplace(): void;
  pad(i: number): number;
  unpad(p: number): number;
  fiveMade(p: number, c: number): boolean;
  firstFive(ci: number): number;
};

function gomokuTree(e: Eng, k: number, budget: { n: number }): number {
  if (k <= 0 || budget.n > CAP) return 0;
  let total = 0;
  for (const p of e.vcfCandidates(1)) {
    if (++budget.n > CAP) break;
    total++;
    e.place(p, 1);
    if (!e.fiveMade(p, 1)) {
      const r = e.firstFive(0);
      // 对方要挡的点；黑棋双四或活四时对方挡不住，这条线到头
      if (r >= 0 && k > 1) {
        // 对方挡的时候自己成五：这条线不成立
        e.place(r, 2);
        total += gomokuTree(e, k - 1, budget);
        e.unplace();
      }
    }
    e.unplace();
  }
  return total;
}

const dist = (a: number, b: number, n: number) => Math.max(Math.abs((a % n) - (b % n)), Math.abs(Math.floor(a / n) - Math.floor(b / n)));

export function gomokuDifficulty(p: { id: string; b: number[]; w: number[]; steps: number; line: number[] }): Difficulty {
  const e = new Engine(15) as unknown as Eng;
  e.setStones(p.b, p.w);
  const cands = e.vcfCandidates(1).map((x) => e.unpad(x));
  const rank = Math.max(0, cands.indexOf(p.line[0]));
  const tree = gomokuTree(e, p.steps, { n: 0 });
  // 沿正解走，记每一手的候选数
  const choices: number[] = [];
  const mine: number[] = [];
  let jumps = 0;
  for (let i = 0; i < p.line.length; i++) {
    const m = p.line[i];
    if (i % 2 === 0) {
      choices.push(e.vcfCandidates(1).length);
      // 和自己上一手、对方刚挡的那手都离得远，才算"跳"
      const ref = [mine[mine.length - 1], p.line[i - 1]].filter((x) => x !== undefined);
      if (ref.length && ref.every((r) => dist(r, m, 15) > 2)) jumps++;
      mine.push(m);
    }
    e.play(m, i % 2 === 0 ? 1 : 2);
  }
  const avgChoices = choices.reduce((a, b) => a + b, 0) / Math.max(1, choices.length);
  return { id: p.id, steps: p.steps, stones: p.b.length + p.w.length, first: cands.length, avgChoices: +avgChoices.toFixed(2), tree, rank, jumps, score: 0 };
}

// ---------- 吃子题 ----------

function attackerMoves(s: GoState, t: number): number[] {
  const g = groupAt(s.board, s.size, t);
  const nb = neighbors(s.size);
  const set = new Set<number>(g.libs);
  for (const l of g.libs) for (const q of nb[l]) if (s.board[q] === 0) set.add(q);
  return [...set].filter((m) => isLegal(s, m));
}

function defenderMoves(s: GoState, t: number): number[] {
  const g = groupAt(s.board, s.size, t);
  return g.libs.filter((m) => isLegal(s, m));
}

function goTree(s: GoState, t: number, k: number, budget: { n: number }): number {
  if (k <= 0 || budget.n > CAP) return 0;
  let total = 0;
  for (const m of attackerMoves(s, t)) {
    if (++budget.n > CAP) break;
    total++;
    const u = cloneGo(s);
    playGo(u, m);
    if (u.board[t] === 0 || k === 1) continue;
    for (const d of defenderMoves(u, t)) {
      if (++budget.n > CAP) break;
      const v = cloneGo(u);
      playGo(v, d);
      total += goTree(v, t, k - 1, budget);
    }
  }
  return total;
}

export function goDifficulty(p: { id: string; size: number; b: number[]; w: number[]; steps: number; line: number[]; target: number; count: number }): Difficulty {
  const s = newGo(p.size);
  for (const i of p.b) s.board[i] = 1;
  for (const i of p.w) s.board[i] = 2;
  s.toMove = 1;
  const g = groupAt(s.board, s.size, p.target);
  const cands = attackerMoves(s, p.target);
  // 显眼程度：直接紧气的点最显眼，其中紧完对方气最少的排前面
  const libsAfter = (m: number) => {
    const u = cloneGo(s);
    playGo(u, m);
    return u.board[p.target] ? groupAt(u.board, u.size, p.target).libs.length : 0;
  };
  const order = [...cands].sort((a, b) => Number(!g.libs.includes(a)) - Number(!g.libs.includes(b)) || libsAfter(a) - libsAfter(b));
  const rank = Math.max(0, order.indexOf(p.line[0]));
  const tree = goTree(s, p.target, p.steps, { n: 0 });
  const choices: number[] = [];
  const u = cloneGo(s);
  const mine: number[] = [];
  let jumps = 0;
  for (let i = 0; i < p.line.length; i++) {
    const m = p.line[i];
    if (i % 2 === 0) {
      if (u.board[p.target]) choices.push(attackerMoves(u, p.target).length);
      if (mine.length && dist(mine[mine.length - 1], m, p.size) > 2) jumps++;
      mine.push(m);
    }
    if (isLegal(u, m)) playGo(u, m);
    if (!u.board[p.target]) break;
  }
  const avgChoices = choices.reduce((a, b) => a + b, 0) / Math.max(1, choices.length);
  return { id: p.id, steps: p.steps, stones: p.b.length + p.w.length, first: cands.length, avgChoices: +avgChoices.toFixed(2), tree, rank, jumps, direct: g.libs.includes(p.line[0]), count: p.count, score: 0 };
}

// ---------- 防守题、逃子题 ----------
// 防守题：白棋的杀法越长、越绕（树越大）越难看出来；白棋冲四线上看着能挡、其实挡不住的点越多越容易上当；
// 正解不在白棋的冲四点上（要挡在更早的地方）再难一档。
export function defendDifficulty(p: { id: string; b: number[]; w: number[]; steps: number; line: number[]; decoys: number }): Difficulty {
  // 黑白对调，白棋的杀法就成了"黑棋的冲四题"，可以用同一把尺子量
  const e = new Engine(15) as unknown as Eng;
  e.setStones(p.w, p.b);
  const tree = gomokuTree(e, p.steps, { n: 0 });
  const onFour = !!(e.flagsAt(p.line[0], 1) & 4);
  return { id: p.id, steps: p.steps, stones: p.b.length + p.w.length, first: p.decoys, avgChoices: 0, tree, rank: onFour ? 0 : 3, jumps: 0, score: 0 };
}

// 逃子题：不救的话对方几手能吃、看着能救的气有几个是陷阱、正解是不是不在气上（反吃、虎、跳……）
export function escapeDifficulty(p: { id: string; size: number; b: number[]; w: number[]; steps: number; line: number[]; target: number; count: number; decoys: number }): Difficulty {
  const s = newGo(p.size);
  for (const i of p.b) s.board[i] = 1;
  for (const i of p.w) s.board[i] = 2;
  const libs = groupAt(s.board, s.size, p.target).libs;
  const direct = libs.includes(p.line[0]);
  return { id: p.id, steps: p.steps, stones: p.b.length + p.w.length, first: p.decoys, avgChoices: libs.length, tree: 0, rank: 0, jumps: 0, direct, count: p.count, score: 0 };
}

// ---------- 综合分 ----------
// 树的大小取对数（人读的量是指数涨的，感受是线性的）；第一手不显眼、要跳着看、局面乱，各加一点。
export function score(d: Difficulty, game: 'gomoku' | 'go', kind?: string): number {
  if (kind === 'defend') return +(Math.log2(1 + d.tree) + d.first * 0.5 + d.rank * 0.5 + Math.max(0, d.stones - 20) * 0.04).toFixed(2);
  if (kind === 'escape')
    return +(Math.min(d.steps, 5) * 1.2 + d.first * 0.8 + (d.direct ? 0 : 1.8) + Math.min(d.count ?? 1, 6) * 0.15 + Math.max(0, d.stones - 14) * 0.04).toFixed(2);
  const t = Math.log2(1 + d.tree);
  const r = Math.min(d.rank, 6) * 0.35;
  const j = d.jumps * 0.6;
  const c = Math.max(0, d.stones - (game === 'gomoku' ? 20 : 14)) * 0.04;
  const tesuji = game === 'go' && d.direct === false ? 1 : 0;
  return +(t + r + j + c + tesuji).toFixed(2);
}

if (process.argv[1]?.endsWith('difficulty.ts')) {
  const game = (process.argv[2] ?? 'gomoku') as 'gomoku' | 'go';
  const OUT = process.argv[3];
  const raw = JSON.parse(readFileSync(`src/puzzles/${game}.json`, 'utf8'));
  const out = raw.map((p: never) => {
    const d = game === 'gomoku' ? gomokuDifficulty(p) : goDifficulty(p);
    d.score = score(d, game);
    return d;
  });
  if (OUT) writeFileSync(OUT, JSON.stringify(out));
  const bySteps = new Map<number, number[]>();
  for (const d of out) bySteps.set(d.steps, [...(bySteps.get(d.steps) ?? []), d.score]);
  for (const [k, v] of [...bySteps].sort((a, b) => a[0] - b[0])) {
    v.sort((a, b) => a - b);
    const q = (f: number) => v[Math.floor(f * (v.length - 1))];
    console.log(`${k} 手 ×${String(v.length).padStart(3)}  分数 最低 ${q(0)}  四分位 ${q(0.25)} / ${q(0.5)} / ${q(0.75)}  最高 ${q(1)}`);
  }
}
