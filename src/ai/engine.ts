// 五子棋 AI 引擎。自由规则和职业规则都会（职业规则：黑棋只认正好五子，不能下禁手）。
//
// 做法：
// 1. 棋盘四周各补 4 格"墙"，取某点左右 4 格时不用判断越界。
// 2. 每个空点、每个方向、黑白双方各缓存一个棋型（查 shapes.ts 的表）。
//    落一子只影响 4 条线上前后 4 格的点，所以每步只更新 32 个点，增量很便宜。
// 3. 由棋型算出每个点的分数和标记（能成五、能成活四或双四、四三、双三……），
//    并维护各类标记的计数，搜索时可以 O(1) 判断"谁有五""谁有活三威胁"。
// 4. 搜索：negamax + alpha-beta + 置换表 + 迭代加深；对方冲四时只考虑必挡点并延伸；
//    对方有活三时只考虑防守点和自己的冲四。高档位另外做 VCF（连续冲四）进攻
//    和"走完后对方有没有 VCF"的安全检查。
// 5. 职业规则：黑棋换一张看左右各 5 格的棋型表，长连、四四当场认出来；像三三的点先记着，
//    真要下的时候再用 rules.ts 精确判定。白棋冲四、黑棋必须挡的那一点是禁手，就是白棋赢。

import { SHAPE, S_BAN, S_FIVE, S_FOUR, S_OPEN_FOUR, S_OPEN_THREE, exactShapes } from './shapes.ts';
import type { LevelConfig } from './levels.ts';
import { forbiddenAt, type Color, type Rule } from '../game/rules.ts';

const PAD = 5;
const EMPTY = 0;
const WALL = 3;

// 点的标记位
export const F_FIVE = 1; // 下这里成五
export const F_WIN = 2; // 下这里成活四或双四（对方没有五的话就赢了）
export const F_FOUR = 4; // 下这里至少成一个四（冲四或活四）
export const F_43 = 8; // 四三
export const F_33 = 16; // 双活三
export const F_THREE = 32; // 下这里成活三
const F_BAN = 64; // 黑棋禁手：长连或四四
const F_MAYBE = 128; // 像三三，要精确判定
const B_FIVE = 0;
const B_WIN = 1;
const B_FOUR = 2;
const B_43 = 3;
const B_33 = 4;
const FLAG_BITS = 6;

// 各棋型在一个方向上的基础分（S_NONE..S_FIVE）
const DIR_BASE = Int32Array.from([0, 3, 12, 70, 60, 700, 900, 6000, 20000, 0]);
const P_FIVE = 10_000_000;
const P_WIN = 1_000_000;
const P_43 = 200_000;
const P_33 = 50_000;

export const WIN_SCORE = 1_000_000_000;
const MAX_PLY = 60;
const TT_LIMIT = 400_000;
const EXACT = 0;
const LOWER = 1;
const UPPER = 2;

interface TTEntry {
  depth: number;
  flag: number;
  value: number;
  move: number;
}

/** 走神的一手：凭感觉在前几个像样的点里挑，自己的五和对方的冲四不会漏 */
const SLIP: LevelConfig = { level: 0, mode: 'greedy', top: 5, temp: 1.4, attack: 1, defense: 0.8, combos: false, missWin: 0, missBlock4: 0, minDelayMs: 0 };

/** 可复现的伪随机数（测试和置换表用） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PositionEval {
  /** 最佳点（不带边框的下标），-1 表示没地方下 */
  best: number;
  /** 最佳点的分（轮到走的一方的角度） */
  score: number;
  /** 实际那一手的分 */
  played: number;
  /** 次佳点和它的分（分数是上界，只用来判断"是不是唯一好棋"） */
  second: number;
  secondScore: number;
  /** 有连续冲四必胜时的第一步，没有是 -1 */
  vcf: number;
}

export class Engine {
  readonly size: number;
  readonly W: number;
  private readonly dirs: Int32Array;
  private readonly board: Uint8Array;
  private readonly interior: Int32Array;
  /** 不带边框的同一张棋盘，精确判定禁手用 */
  private readonly flat: Uint8Array;
  /** 职业规则：黑棋有禁手 */
  private renju = false;
  private exact: Uint8Array = SHAPE;
  private readonly shape: [Uint8Array, Uint8Array];
  private readonly pscore: [Int32Array, Int32Array];
  private readonly pbase: [Int32Array, Int32Array];
  private readonly pflags: [Uint8Array, Uint8Array];
  private readonly cnt: [Int32Array, Int32Array];
  private readonly baseSum: [number, number] = [0, 0];
  private readonly fives: [Set<number>, Set<number>] = [new Set(), new Set()];
  private readonly near: Uint8Array;
  private readonly zob1: Int32Array;
  private readonly zob2: Int32Array;
  private readonly scratch: Float64Array;
  private h1 = 0;
  private h2 = 0;
  private readonly history: number[] = [];

  private tt = new Map<number, TTEntry>();
  private vcfFail = new Map<number, number>();
  private vcfNodes = 0;
  private vcfLimit = 0;
  private deadline = Infinity;
  private aborted = false;
  private width = 10;
  /** 最近一次搜索访问的节点数（调试用） */
  nodes = 0;

  constructor(size = 15) {
    this.size = size;
    const W = size + PAD * 2;
    this.W = W;
    this.dirs = Int32Array.from([1, W, W + 1, W - 1]);
    this.board = new Uint8Array(W * W).fill(WALL);
    const interior: number[] = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) interior.push((y + PAD) * W + x + PAD);
    this.interior = Int32Array.from(interior);
    this.flat = new Uint8Array(size * size);
    this.shape = [new Uint8Array(W * W * 4), new Uint8Array(W * W * 4)];
    this.pscore = [new Int32Array(W * W), new Int32Array(W * W)];
    this.pbase = [new Int32Array(W * W), new Int32Array(W * W)];
    this.pflags = [new Uint8Array(W * W), new Uint8Array(W * W)];
    this.cnt = [new Int32Array(FLAG_BITS), new Int32Array(FLAG_BITS)];
    this.near = new Uint8Array(W * W);
    this.scratch = new Float64Array(W * W);
    const rnd = mulberry32(0x5eed);
    this.zob1 = new Int32Array(W * W * 2);
    this.zob2 = new Int32Array(W * W * 2);
    for (let i = 0; i < this.zob1.length; i++) {
      this.zob1[i] = (rnd() * 4294967296) | 0;
      this.zob2[i] = (rnd() * 4294967296) | 0;
    }
    this.reset();
  }

  // ---------- 坐标 ----------

  pad(i: number): number {
    return (Math.floor(i / this.size) + PAD) * this.W + (i % this.size) + PAD;
  }

  unpad(p: number): number {
    return (Math.floor(p / this.W) - PAD) * this.size + (p % this.W) - PAD;
  }

  // ---------- 局面 ----------

  reset(): void {
    for (const p of this.interior) this.board[p] = EMPTY;
    this.flat.fill(EMPTY);
    this.history.length = 0;
    this.h1 = 0;
    this.h2 = 0;
    this.near.fill(0);
    for (const ci of [0, 1] as const) {
      this.cnt[ci].fill(0);
      this.baseSum[ci] = 0;
      this.fives[ci].clear();
      this.pscore[ci].fill(0);
      this.pbase[ci].fill(0);
      this.pflags[ci].fill(0);
    }
    for (const p of this.interior) {
      for (let d = 0; d < 4; d++) {
        this.shape[0][p * 4 + d] = this.calcShape(p, d, 1);
        this.shape[1][p * 4 + d] = this.calcShape(p, d, 2);
      }
      this.addPoint(p);
    }
  }

  /** moves 是不带边框的下标（0..size*size-1），黑先 */
  setPosition(moves: readonly number[], rule: Rule = 'free'): void {
    this.setRule(rule);
    this.reset();
    moves.forEach((m, n) => this.place(this.pad(m), n % 2 === 0 ? 1 : 2));
  }

  /** 直接摆子（题目用）：黑白各一组，不按手顺 */
  setStones(black: readonly number[], white: readonly number[], rule: Rule = 'free'): void {
    this.setRule(rule);
    this.reset();
    for (const m of black) this.place(this.pad(m), 1);
    for (const m of white) this.place(this.pad(m), 2);
  }

  private setRule(rule: Rule): void {
    this.renju = rule === 'renju';
    if (this.renju) this.exact = exactShapes();
  }

  /** c 能不能下在空点 p：只有职业规则的黑棋有不能下的点 */
  private legal(p: number, c: number): boolean {
    if (!this.renju || c !== 1) return true;
    const f = this.pflags[0][p];
    if (f & F_BAN) return false;
    return !(f & F_MAYBE) || !forbiddenAt(this.flat, this.unpad(p), this.size);
  }

  /** 在当前局面上落一子 / 撤回一子（题目页按步推进用） */
  play(i: number, c: Color): void {
    this.place(this.pad(i), c);
  }

  undo(): void {
    this.unplace();
  }

  get moveCount(): number {
    return this.history.length;
  }

  private calcShape(p: number, d: number, c: number): number {
    const b = this.board;
    const o = this.dirs[d];
    if (this.renju && c === 1) {
      let code = 0;
      for (let k = 5; k >= -5; k--) {
        if (k === 0) continue;
        const v = b[p + k * o];
        code = code * 3 + (v > 2 ? 2 : v);
      }
      return this.exact[code];
    }
    let code = 0;
    let v = b[p - 4 * o];
    code += v === EMPTY ? 0 : v === c ? 1 : 2;
    v = b[p - 3 * o];
    code += 3 * (v === EMPTY ? 0 : v === c ? 1 : 2);
    v = b[p - 2 * o];
    code += 9 * (v === EMPTY ? 0 : v === c ? 1 : 2);
    v = b[p - o];
    code += 27 * (v === EMPTY ? 0 : v === c ? 1 : 2);
    v = b[p + o];
    code += 81 * (v === EMPTY ? 0 : v === c ? 1 : 2);
    v = b[p + 2 * o];
    code += 243 * (v === EMPTY ? 0 : v === c ? 1 : 2);
    v = b[p + 3 * o];
    code += 729 * (v === EMPTY ? 0 : v === c ? 1 : 2);
    v = b[p + 4 * o];
    code += 2187 * (v === EMPTY ? 0 : v === c ? 1 : 2);
    return SHAPE[code];
  }

  private addPoint(p: number): void {
    for (let ci = 0; ci < 2; ci++) {
      const sh = this.shape[ci];
      const at = p * 4;
      let fives = 0;
      let openFours = 0;
      let fours = 0;
      let openThrees = 0;
      let bans = 0;
      let base = 0;
      for (let d = 0; d < 4; d++) {
        const s = sh[at + d];
        base += DIR_BASE[s];
        if (s === S_FIVE) fives++;
        else if (s === S_OPEN_FOUR) openFours++;
        else if (s === S_FOUR) fours++;
        else if (s === S_OPEN_THREE) openThrees++;
        else if (s === S_BAN) bans++;
      }
      let flags = 0;
      let score = base;
      if (fives) {
        flags |= F_FIVE;
        score = P_FIVE;
      } else if (this.renju && ci === 0 && (bans || openFours + fours >= 2 || openThrees >= 2)) {
        // 禁手（或很像禁手）：对黑棋没有价值，白棋也不用去防
        flags = bans || openFours + fours >= 2 ? F_BAN : F_MAYBE;
        openFours = fours = openThrees = base = score = 0;
      } else if (openFours || fours >= 2) {
        flags |= F_WIN;
        score += P_WIN;
      } else if (fours && openThrees) {
        flags |= F_43;
        score += P_43;
      } else if (openThrees >= 2) {
        flags |= F_33;
        score += P_33;
      }
      if (openFours || fours) flags |= F_FOUR;
      if (openThrees) flags |= F_THREE;
      this.pscore[ci][p] = score;
      this.pbase[ci][p] = base;
      this.pflags[ci][p] = flags;
      this.baseSum[ci] += base;
      if (flags) {
        const c = this.cnt[ci];
        for (let b = 0; b < FLAG_BITS; b++) if (flags & (1 << b)) c[b]++;
        if (flags & F_FIVE) this.fives[ci].add(p);
      }
    }
  }

  private removePoint(p: number): void {
    for (let ci = 0; ci < 2; ci++) {
      this.baseSum[ci] -= this.pbase[ci][p];
      const flags = this.pflags[ci][p];
      if (flags) {
        const c = this.cnt[ci];
        for (let b = 0; b < FLAG_BITS; b++) if (flags & (1 << b)) c[b]--;
        if (flags & F_FIVE) this.fives[ci].delete(p);
      }
      this.pscore[ci][p] = 0;
      this.pbase[ci][p] = 0;
      this.pflags[ci][p] = 0;
    }
  }

  private refreshAround(p: number): void {
    const far = this.renju ? 5 : 4;
    for (let d = 0; d < 4; d++) {
      const o = this.dirs[d];
      for (let k = -far; k <= far; k++) {
        if (k === 0) continue;
        const q = p + k * o;
        if (this.board[q] !== EMPTY) continue;
        this.removePoint(q);
        this.shape[0][q * 4 + d] = this.calcShape(q, d, 1);
        this.shape[1][q * 4 + d] = this.calcShape(q, d, 2);
        this.addPoint(q);
      }
    }
  }

  private place(p: number, c: number): void {
    this.removePoint(p);
    this.board[p] = c;
    this.flat[this.unpad(p)] = c;
    const z = p * 2 + c - 1;
    this.h1 ^= this.zob1[z];
    this.h2 ^= this.zob2[z];
    this.history.push(p);
    const W = this.W;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.near[p + dy * W + dx]++;
    this.refreshAround(p);
  }

  private unplace(): void {
    const p = this.history.pop();
    if (p === undefined) return;
    const c = this.board[p];
    this.board[p] = EMPTY;
    this.flat[this.unpad(p)] = EMPTY;
    const z = p * 2 + c - 1;
    this.h1 ^= this.zob1[z];
    this.h2 ^= this.zob2[z];
    const W = this.W;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) this.near[p + dy * W + dx]--;
    for (let d = 0; d < 4; d++) {
      this.shape[0][p * 4 + d] = this.calcShape(p, d, 1);
      this.shape[1][p * 4 + d] = this.calcShape(p, d, 2);
    }
    this.addPoint(p);
    this.refreshAround(p);
  }

  private key(c: number): number {
    const h1 = c === 2 ? this.h1 ^ 0x2545f491 : this.h1;
    return (h1 >>> 0) * 2097152 + ((this.h2 >>> 0) & 0x1fffff);
  }

  // ---------- 查询（测试和界面也会用） ----------

  /** 某方能成五的点（不带边框的下标） */
  fivePoints(c: Color): number[] {
    return [...this.fives[c - 1]].map((p) => this.unpad(p));
  }

  /** 某点对某方的标记 */
  flagsAt(i: number, c: Color): number {
    return this.pflags[c - 1][this.pad(i)];
  }

  private firstFive(ci: number): number {
    for (const p of this.fives[ci]) return p;
    return -1;
  }

  private bestWithFlag(ci: number, flag: number): number {
    let best = -1;
    let bestScore = -1;
    for (const p of this.interior) {
      if (this.board[p] !== EMPTY || !(this.pflags[ci][p] & flag)) continue;
      if (this.pscore[ci][p] > bestScore) {
        bestScore = this.pscore[ci][p];
        best = p;
      }
    }
    return best;
  }

  private anyEmpty(c: number): number {
    let best = -1;
    let bestDist = Infinity;
    const mid = (this.size - 1) / 2;
    for (const p of this.interior) {
      if (this.board[p] !== EMPTY || !this.legal(p, c)) continue;
      const x = (p % this.W) - PAD;
      const y = Math.floor(p / this.W) - PAD;
      const dist = Math.abs(x - mid) + Math.abs(y - mid);
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    return best;
  }

  // ---------- 选点 ----------

  /** 为 c 选一步棋（返回不带边框的下标；棋盘满了返回 -1） */
  choose(c: Color, cfg: LevelConfig, rng: () => number = Math.random): number {
    const p = this.choosePadded(c, cfg, rng);
    return p < 0 ? -1 : this.unpad(p);
  }

  private choosePadded(c: Color, cfg: LevelConfig, rng: () => number): number {
    const n = this.history.length;
    if (n === 0) return this.pad(Math.floor((this.size * this.size) / 2));
    if (n === 1) return this.openingReply(rng);
    const slip = cfg.mode === 'search' && !!cfg.slip && rng() < cfg.slip;
    const p = cfg.mode === 'greedy' ? this.greedy(c, cfg, rng) : slip ? this.greedy(c, { ...SLIP, missBlock3: cfg.slipBlock3 ?? 0 }, rng) : this.search(c, cfg, rng);
    return p >= 0 ? p : this.anyEmpty(c);
  }

  /** 第二手：贴着对方第一子下，偏向中心 */
  private openingReply(rng: () => number): number {
    const first = this.history[0];
    const W = this.W;
    const mid = (this.size - 1) / 2;
    const opts: { p: number; w: number }[] = [];
    for (const off of [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1]) {
      const p = first + off;
      if (this.board[p] !== EMPTY) continue;
      const x = (p % W) - PAD;
      const y = Math.floor(p / W) - PAD;
      const diag = Math.abs(off) === W + 1 || Math.abs(off) === W - 1;
      opts.push({ p, w: (diag ? 1.2 : 1) / (1 + Math.abs(x - mid) + Math.abs(y - mid)) });
    }
    if (!opts.length) return this.anyEmpty(2);
    const total = opts.reduce((s, o) => s + o.w, 0);
    let r = rng() * total;
    for (const o of opts) {
      r -= o.w;
      if (r <= 0) return o.p;
    }
    return opts[opts.length - 1].p;
  }

  private candidates(): number[] {
    const out: number[] = [];
    for (const p of this.interior) if (this.board[p] === EMPTY && this.near[p] > 0) out.push(p);
    return out;
  }

  // ---------- 低档：贪心 + 故意犯错 ----------

  private greedy(c: Color, cfg: LevelConfig, rng: () => number): number {
    const ci = c - 1;
    const oi = 2 - c;
    const ownFive = this.firstFive(ci);
    const block = this.firstFive(oi);
    const oppFive = block >= 0 && this.legal(block, c) ? block : -1;
    if (ownFive >= 0 && rng() >= (cfg.missWin ?? 0)) return ownFive;
    if (oppFive >= 0 && rng() >= (cfg.missBlock4 ?? 0)) return oppFive;

    let cands = this.candidates().filter((p) => p !== ownFive && p !== oppFive && this.legal(p, c));
    if (this.cnt[oi][B_WIN] > 0 && rng() >= (cfg.missBlock3 ?? 0)) {
      const defend = cands.filter(
        (p) => this.pflags[ci][p] & (F_FOUR | F_FIVE) || this.pflags[oi][p] & (F_WIN | F_FOUR),
      );
      if (defend.length) cands = defend;
    }
    if (!cands.length) return ownFive >= 0 ? ownFive : oppFive;

    const own = cfg.combos ? this.pscore[ci] : this.pbase[ci];
    const opp = cfg.combos ? this.pscore[oi] : this.pbase[oi];
    const atk = cfg.attack ?? 1;
    const def = cfg.defense ?? 1;
    for (const p of cands) this.scratch[p] = own[p] * atk + opp[p] * def + rng() * 0.5;
    cands.sort((a, b) => this.scratch[b] - this.scratch[a]);

    const top = Math.min(cfg.top ?? 1, cands.length);
    const temp = cfg.temp ?? 1;
    const weights: number[] = [];
    let total = 0;
    for (let i = 0; i < top; i++) {
      const w = Math.exp(-i / temp);
      weights.push(w);
      total += w;
    }
    let r = rng() * total;
    for (let i = 0; i < top; i++) {
      r -= weights[i];
      if (r <= 0) return cands[i];
    }
    return cands[0];
  }

  // ---------- 高档：搜索 ----------

  private genMoves(c: number, width: number): number[] {
    const ci = c - 1;
    const oi = 2 - c;
    const threat = this.cnt[oi][B_WIN] > 0;
    const mine = this.pflags[ci];
    const theirs = this.pflags[oi];
    const sc = this.pscore[ci];
    const so = this.pscore[oi];
    const list: number[] = [];
    for (const p of this.interior) {
      if (this.board[p] !== EMPTY || this.near[p] === 0) continue;
      if (threat && !(mine[p] & (F_FOUR | F_FIVE)) && !(theirs[p] & (F_WIN | F_FOUR | F_FIVE))) continue;
      if (!this.legal(p, c)) continue;
      this.scratch[p] = sc[p] + so[p] * 0.85;
      list.push(p);
    }
    list.sort((a, b) => this.scratch[b] - this.scratch[a]);
    const limit = threat ? width + 6 : width;
    if (list.length > limit) list.length = limit;
    return list;
  }

  private evaluate(c: number): number {
    const ci = c - 1;
    const oi = 2 - c;
    const cc = this.cnt[ci];
    const oc = this.cnt[oi];
    let v = this.baseSum[ci] * 1.1 - this.baseSum[oi];
    if (cc[B_43] > 0 && oc[B_FOUR] === 0) v += 400_000;
    else if (cc[B_33] > 0 && oc[B_FOUR] === 0) v += 150_000;
    if (oc[B_WIN] > 0) v -= 4000 * Math.min(oc[B_WIN], 4);
    if (oc[B_43] > 0) v -= 6000;
    return v;
  }

  private negamax(depth: number, alpha: number, beta: number, c: number, ply: number): number {
    if (this.aborted) return 0;
    if ((++this.nodes & 1023) === 0 && performance.now() > this.deadline) {
      this.aborted = true;
      return 0;
    }
    const ci = c - 1;
    const oi = 2 - c;
    const o = 3 - c;
    const cc = this.cnt[ci];
    const oc = this.cnt[oi];
    if (cc[B_FIVE] > 0) return WIN_SCORE - ply;
    if (oc[B_FIVE] >= 2) return -(WIN_SCORE - ply - 1);
    if (oc[B_FIVE] === 1) {
      if (ply >= MAX_PLY) return this.evaluate(c);
      // 必须挡：只有一个选择，不消耗深度
      const q = this.firstFive(oi);
      if (!this.legal(q, c)) return -(WIN_SCORE - ply - 1);
      this.place(q, c);
      const v = -this.negamax(depth, -beta, -alpha, o, ply + 1);
      this.unplace();
      return v;
    }
    if (cc[B_WIN] > 0) return WIN_SCORE - ply - 2;
    if (depth <= 0) return this.evaluate(c);

    const key = this.key(c);
    const hit = this.tt.get(key);
    let ttMove = -1;
    if (hit) {
      ttMove = hit.move;
      if (hit.depth >= depth) {
        if (hit.flag === EXACT) return hit.value;
        if (hit.flag === LOWER && hit.value >= beta) return hit.value;
        if (hit.flag === UPPER && hit.value <= alpha) return hit.value;
      }
    }

    const width = ply < 2 ? this.width : Math.max(6, this.width - 2);
    const moves = this.genMoves(c, width);
    // 对方有活三，能防的点全是禁手
    if (!moves.length) return oc[B_WIN] > 0 ? -(WIN_SCORE - ply - 3) : 0;
    if (ttMove >= 0) {
      const at = moves.indexOf(ttMove);
      if (at > 0) {
        moves.splice(at, 1);
        moves.unshift(ttMove);
      }
    }

    const alpha0 = alpha;
    let best = -Infinity;
    let bestMove = moves[0];
    for (const m of moves) {
      this.place(m, c);
      const v = -this.negamax(depth - 1, -beta, -alpha, o, ply + 1);
      this.unplace();
      if (this.aborted) return 0;
      if (v > best) {
        best = v;
        bestMove = m;
      }
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    if (this.tt.size > TT_LIMIT) this.tt.clear();
    this.tt.set(key, {
      depth,
      flag: best <= alpha0 ? UPPER : best >= beta ? LOWER : EXACT,
      value: best,
      move: bestMove,
    });
    return best;
  }

  private search(c: Color, cfg: LevelConfig, rng: () => number): number {
    const ci = c - 1;
    const oi = 2 - c;
    const o = 3 - c;
    const own = this.firstFive(ci);
    if (own >= 0) return own;
    const opp = this.firstFive(oi);
    if (opp >= 0) return this.legal(opp, c) ? opp : (this.genMoves(c, 1)[0] ?? -1);
    const win = this.bestWithFlag(ci, F_WIN);
    if (win >= 0) return win;
    if ((cfg.vcf ?? 0) > 0) {
      const m = this.vcfFrom(c, cfg.vcf ?? 0, cfg.vcfNodes ?? 5000);
      if (m >= 0) return m;
    }

    this.width = cfg.width ?? 10;
    let roots = this.genMoves(c, this.width + 4);
    if (!roots.length) return -1;
    if (roots.length === 1) return roots[0];

    this.tt.clear();
    this.aborted = false;
    this.nodes = 0;
    const start = performance.now();
    const budget = cfg.timeMs ?? 1000;
    let scores = new Map<number, number>();
    for (let depth = 1; depth <= (cfg.depth ?? 4); depth++) {
      // 前两层一定算完，之后受时间限制
      this.deadline = depth <= 2 ? Infinity : start + budget;
      const res = new Map<number, number>();
      let alpha = -Infinity;
      for (const m of roots) {
        this.place(m, c);
        const v = -this.negamax(depth - 1, -Infinity, -alpha, o, 1);
        this.unplace();
        if (this.aborted) break;
        res.set(m, v);
        if (v > alpha) alpha = v;
      }
      if (this.aborted) break;
      scores = res;
      roots = [...roots].sort((a, b) => (res.get(b) ?? -Infinity) - (res.get(a) ?? -Infinity));
      const best = res.get(roots[0]) ?? 0;
      if (Math.abs(best) > WIN_SCORE / 2) break; // 已经算出胜负
      if (performance.now() - start > budget * 0.55) break; // 下一层大概率算不完
    }
    this.deadline = Infinity;

    let choice = roots[0];
    const bestScore = scores.get(choice) ?? 0;
    if ((cfg.rootNoise ?? 0) > 0 && Math.abs(bestScore) < WIN_SCORE / 2) {
      const near = roots
        .slice(0, 3)
        .filter((m) => (scores.get(m) ?? -Infinity) >= bestScore - (cfg.rootNoise ?? 0));
      choice = near[Math.floor(rng() * near.length)] ?? choice;
    }

    if (cfg.safety && bestScore < WIN_SCORE / 2) {
      const ordered = [choice, ...roots.filter((m) => m !== choice)];
      const safe = this.safeMove(c, ordered.slice(0, cfg.safetyTries ?? 6), cfg);
      if (safe >= 0) choice = safe;
    }
    return choice;
  }

  /** 依次试候选，返回第一个走完后对方没有 VCF 的点；都不行返回 -1 */
  private safeMove(c: number, ordered: number[], cfg: LevelConfig): number {
    const o = 3 - c;
    for (const m of ordered) {
      this.place(m, c);
      this.vcfNodes = 0;
      this.vcfLimit = cfg.vcfNodes ?? 5000;
      this.vcfFail.clear();
      const threat = this.vcfRec(o, cfg.vcf ?? 12);
      this.unplace();
      if (threat < 0) return m;
    }
    return -1;
  }

  // ---------- VCF：连续冲四取胜 ----------

  /** 如果 c（轮到 c 走）有连续冲四的杀法，返回第一步（带边框的下标），否则 -1 */
  private vcfFrom(c: number, depth: number, limit: number): number {
    this.vcfNodes = 0;
    this.vcfLimit = limit;
    this.vcfFail.clear();
    return this.vcfRec(c, depth);
  }

  /** 测试用：返回不带边框的下标 */
  findVcf(c: Color, depth = 16, limit = 20000): number {
    const p = this.vcfFrom(c, depth, limit);
    return p < 0 ? -1 : this.unpad(p);
  }

  // ---------- 连续冲四题：精确求最少几手 ----------

  /**
   * 轮到 c，能不能在 k 手之内（只算 c 自己的手，最后一手成五）靠连续冲四赢下来。
   * 每一手都必须是冲四（或活四、双四）；对方只能挡；对方挡出四来要先挡回去，挡回去的那手也必须是冲四。
   */
  vcfWithin(c: Color, k: number, limit = 300_000): boolean {
    this.vcfNodes = 0;
    this.vcfLimit = limit;
    this.stepFail.clear();
    return this.within(c, k);
  }

  /** 最少几手能连续冲四赢；maxK 手内赢不了返回 -1 */
  vcfSteps(c: Color, maxK = 9, limit = 300_000): number {
    for (let k = 1; k <= maxK; k++) if (this.vcfWithin(c, k, limit)) return k;
    return -1;
  }

  /** k 手之内能赢的所有第一手（不带边框的下标） */
  vcfFirstMoves(c: Color, k: number, limit = 300_000): number[] {
    const out: number[] = [];
    for (const p of this.vcfCandidates(c)) {
      this.vcfNodes = 0;
      this.vcfLimit = limit;
      this.stepFail.clear();
      if (this.stepTry(c, p, k)) out.push(this.unpad(p));
    }
    return out;
  }

  /** 落完 c 的一手 i 以后，对方被逼着下哪：对方要挡的五点（活四、双四时挑一个）；没有就是 -1 */
  forcedReply(c: Color): number {
    const p = this.firstFive(c - 1);
    return p < 0 ? -1 : this.unpad(p);
  }

  private stepFail = new Map<number, number>();

  private vcfCandidates(c: number): number[] {
    const ci = c - 1;
    const oi = 2 - c;
    const own = this.firstFive(ci);
    if (own >= 0) return [own];
    if (this.cnt[oi][B_FIVE] > 0) {
      if (this.cnt[oi][B_FIVE] >= 2) return [];
      const q = this.firstFive(oi);
      return this.pflags[ci][q] & F_FOUR ? [q] : [];
    }
    const out: number[] = [];
    for (const p of this.interior) if (this.board[p] === EMPTY && this.pflags[ci][p] & F_FOUR) out.push(p);
    out.sort((a, b) => this.pscore[ci][b] - this.pscore[ci][a]);
    return out;
  }

  private within(c: number, k: number): boolean {
    if (k <= 0 || ++this.vcfNodes > this.vcfLimit) return false;
    const ci = c - 1;
    if (this.firstFive(ci) >= 0) return true;
    if (k === 1) return false;
    const key = this.key(c);
    const failed = this.stepFail.get(key);
    if (failed !== undefined && failed >= k) return false;
    for (const p of this.vcfCandidates(c)) {
      if (this.stepTry(c, p, k)) return true;
      if (this.vcfNodes > this.vcfLimit) return false;
    }
    this.stepFail.set(key, k);
    return false;
  }

  /** c 下 p（带边框），对方挡，然后 c 还要在 k-1 手内赢 */
  private stepTry(c: number, p: number, k: number): boolean {
    const ci = c - 1;
    const oi = 2 - c;
    if (this.board[p] !== EMPTY) return false;
    this.place(p, c);
    let ok = false;
    if (this.fiveMade(p, c)) ok = true;
    else if (this.cnt[oi][B_FIVE] > 0) ok = false;
    else if (this.cnt[ci][B_FIVE] >= 2) ok = k >= 2;
    else if (this.cnt[ci][B_FIVE] === 1) {
      this.place(this.firstFive(ci), 3 - c);
      ok = this.within(c, k - 1);
      this.unplace();
    }
    this.unplace();
    return ok;
  }

  /** 刚下的 p 是不是已经连成五（或更长） */
  private fiveMade(p: number, c: number): boolean {
    for (const d of this.dirs) {
      let n = 1;
      for (let q = p + d; this.board[q] === c; q += d) n++;
      for (let q = p - d; this.board[q] === c; q -= d) n++;
      if (n >= 5) return true;
    }
    return false;
  }

  // ---------- 复盘分析 ----------

  /**
   * 分析一个局面（轮到 c 走）：最佳点、局势分（c 的角度），以及实际下的那一手 played 的分。
   * 分数和搜索用的是同一把尺子：±WIN_SCORE 附近表示算出了胜负。
   * banned：不要推荐的点（AI 分析找第二、第三手时排除前面的）。禁手不用传，按 setPosition 的规则自己避开。
   */
  analyzePosition(c: Color, playedIdx: number, timeMs = 300, maxDepth = 8, banned?: ReadonlySet<number>): PositionEval {
    const ci = c - 1;
    const o = 3 - c;
    const played = playedIdx >= 0 ? this.pad(playedIdx) : -1;
    const second = { move: -1, score: -Infinity };
    const isBanned = (p: number) => !!banned?.size && banned.has(this.unpad(p));
    let vcfP = this.vcfFrom(c, 20, 30000);
    if (vcfP >= 0 && isBanned(vcfP)) vcfP = -1;
    const vcf = vcfP >= 0 ? this.unpad(vcfP) : -1;
    const won = WIN_SCORE - 20;

    let playedScore = NaN;
    if (played >= 0) {
      if (this.pflags[ci][played] & F_FIVE) playedScore = WIN_SCORE;
      else if (vcfP >= 0 && (played === vcfP || this.keepsWin(c, played))) playedScore = won;
    }
    if (vcfP >= 0 && (played < 0 || !Number.isNaN(playedScore))) {
      return { best: vcf, score: won, played: playedScore, second: -1, secondScore: -Infinity, vcf };
    }

    this.width = 13;
    let roots = this.genMoves(c, 17).filter((m) => m !== played && !isBanned(m));
    if (played >= 0) roots.unshift(played);
    if (!roots.length) return { best: -1, score: 0, played: 0, second: -1, secondScore: -Infinity, vcf };

    this.tt.clear();
    this.aborted = false;
    this.nodes = 0;
    const start = performance.now();
    let scores = new Map<number, number>();
    let prev = new Map<number, number>();
    let order = roots;
    for (let depth = 1; depth <= maxDepth; depth++) {
      this.deadline = depth <= 2 ? Infinity : start + timeMs;
      const res = new Map<number, number>();
      let alpha = -Infinity;
      // 实际那一手用全窗口算，得到准确的分；其余只需要知道是不是更好
      const list = played >= 0 ? [played, ...order.filter((m) => m !== played)] : order;
      for (const m of list) {
        this.place(m, c);
        const v = m === played
          ? -this.negamax(depth - 1, -Infinity, Infinity, o, 1)
          : -this.negamax(depth - 1, -Infinity, -alpha, o, 1);
        this.unplace();
        if (this.aborted) break;
        res.set(m, v);
        if (v > alpha) alpha = v;
      }
      if (this.aborted) break;
      prev = scores;
      scores = res;
      order = [...roots].sort((a, b) => (res.get(b) ?? -Infinity) - (res.get(a) ?? -Infinity));
      if (Math.abs(res.get(order[0]) ?? 0) > WIN_SCORE / 2) break;
      if (performance.now() - start > timeMs * 0.55) break;
    }
    this.deadline = Infinity;
    // 估值偏向轮到走的一方，奇数层和偶数层的分会来回跳：取最后两层的平均
    const smooth = new Map<number, number>();
    for (const [m, v] of scores) {
      const pv = prev.get(m);
      smooth.set(m, pv === undefined || Math.abs(v) > WIN_SCORE / 2 || Math.abs(pv) > WIN_SCORE / 2 ? v : (v + pv) / 2);
    }
    scores = smooth;
    order = [...scores.keys()].sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));

    const bestP = order[0];
    let score = scores.get(bestP) ?? 0;
    for (const m of order.slice(1)) {
      const v = scores.get(m);
      if (v !== undefined) {
        second.move = m;
        second.score = v;
        break;
      }
    }
    if (Number.isNaN(playedScore) && played >= 0) playedScore = scores.get(played) ?? score;
    let best = this.unpad(bestP);
    if (vcfP >= 0) {
      best = vcf;
      score = won;
    }
    return {
      best,
      score,
      played: playedScore,
      second: second.move >= 0 ? this.unpad(second.move) : -1,
      secondScore: second.score,
      vcf,
    };
  }

  /** c 下了 p 之后，是不是还保持着连续冲四的必胜 */
  private keepsWin(c: number, p: number): boolean {
    const ci = c - 1;
    const oi = 2 - c;
    this.place(p, c);
    let ok = false;
    if (this.cnt[oi][B_FIVE] > 0) ok = false;
    else if (this.cnt[ci][B_FIVE] >= 2) ok = true;
    else if (this.cnt[ci][B_FIVE] === 1) {
      const q = this.firstFive(ci);
      if (!this.legal(q, 3 - c)) ok = true;
      else {
        this.place(q, 3 - c);
        ok = this.vcfFrom(c, 20, 30000) >= 0;
        this.unplace();
      }
    }
    this.unplace();
    return ok;
  }

  /** 某方的威胁：能成五的点数、能成活四/双四的点数（= 有活三） */
  threats(c: Color): { fives: number; wins: number } {
    return { fives: this.cnt[c - 1][B_FIVE], wins: this.cnt[c - 1][B_WIN] };
  }

  private vcfRec(c: number, depth: number): number {
    if (++this.vcfNodes > this.vcfLimit) return -1;
    const ci = c - 1;
    const oi = 2 - c;
    const own = this.firstFive(ci);
    if (own >= 0) return own;
    if (this.cnt[oi][B_FIVE] > 0) {
      if (this.cnt[oi][B_FIVE] >= 2) return -1;
      const q = this.firstFive(oi);
      if (!(this.pflags[ci][q] & F_FOUR)) return -1;
      return this.vcfTry(c, q, depth) ? q : -1;
    }
    const win = this.bestWithFlag(ci, F_WIN);
    if (win >= 0) return win;
    if (depth <= 0) return -1;
    const key = this.key(c);
    const failed = this.vcfFail.get(key);
    if (failed !== undefined && failed >= depth) return -1;

    const fours: number[] = [];
    for (const p of this.interior) {
      if (this.board[p] === EMPTY && this.pflags[ci][p] & F_FOUR) fours.push(p);
    }
    fours.sort((a, b) => this.pscore[ci][b] - this.pscore[ci][a]);
    for (const p of fours) {
      if (this.vcfTry(c, p, depth)) return p;
      if (this.vcfNodes > this.vcfLimit) return -1;
    }
    this.vcfFail.set(key, depth);
    return -1;
  }

  private vcfTry(c: number, p: number, depth: number): boolean {
    const ci = c - 1;
    const oi = 2 - c;
    this.place(p, c);
    let ok = false;
    if (this.cnt[oi][B_FIVE] > 0) ok = false;
    else if (this.cnt[ci][B_FIVE] >= 2) ok = true;
    else if (this.cnt[ci][B_FIVE] === 1) {
      const q = this.firstFive(ci);
      if (!this.legal(q, 3 - c)) ok = true;
      else {
        this.place(q, 3 - c);
        ok = this.vcfRec(c, depth - 1) >= 0;
        this.unplace();
      }
    }
    this.unplace();
    return ok;
  }
}
