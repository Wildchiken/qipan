// 五子棋做题用的"连续威胁"必胜搜索（黑棋进攻）。
// 黑棋每一手都得是威胁：冲四、活四、活三、四三、三三，或者下完以后有连续冲四杀。
// 白棋每一手都试遍棋盘上所有空点（包括反冲四，反冲几回都行），所以"黑棋必胜"的结论是可靠的：
// 白棋没有任何一手能化解。黑棋只走威胁手，是为了让搜索有尽头；不走威胁的慢棋不算进来。
// 算不完（超出节点上限）就老实说不知道，不冒充"能赢"或"不行"。

import { Engine, F_33, F_43, F_FOUR, F_THREE, F_WIN } from '../ai/engine.ts';

/** 黑棋还要几手赢；LOSE：白棋能化解；UNKNOWN：在上限里算不完 */
export const LOSE = -1;
export const UNKNOWN = -2;

const DIRS = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
] as const;

/** 连续冲四最多看几手 */
const VCF_K = 8;
/** 每次找连续冲四最多看多少个局面 */
export let VCF_NODES = 6_000;
export function setVcfNodes(n: number): void {
  VCF_NODES = n;
}

export class Prover {
  private nodes = 0;
  private aborted = false;
  /** 白棋应着里查过的局面：键 → 结果 */
  private memo = new Map<string, number>();

  private readonly e: Engine;
  private readonly st: Uint8Array;
  private readonly limit: number;
  private readonly size: number;
  /** 最多算多少毫秒（网页里用，免得卡住界面）；离线算不限 */
  private readonly ms: number;
  private until = Infinity;

  constructor(e: Engine, st: Uint8Array, limit = 400_000, ms = Infinity) {
    this.e = e;
    this.st = st;
    this.limit = limit;
    this.ms = ms;
    this.size = Math.round(Math.sqrt(st.length));
  }

  /** 白棋刚下完、轮到黑棋：黑棋能不能在 d 手威胁之内赢，返回 [几手, 第一手] */
  black(d: number): [number, number] {
    this.reset();
    const r = this.bl(d);
    return this.aborted && r[0] < 0 ? [UNKNOWN, -1] : r;
  }

  /** 黑棋刚下完、轮到白棋：白棋怎么应黑棋都赢的话，返回 [黑棋还要几手, 白棋最顽强的一手]；LOSE 时第二个是白棋能化解的那一手 */
  white(d: number): [number, number] {
    this.reset();
    const r = this.wh(d);
    return this.aborted && r[0] < 0 ? [UNKNOWN, -1] : r;
  }

  private reset(): void {
    this.nodes = 0;
    this.aborted = false;
    this.until = performance.now() + this.ms;
    this.memo.clear();
  }

  private play(i: number, c: 1 | 2): void {
    this.e.play(i, c);
    this.st[i] = c;
  }

  private undo(i: number): void {
    this.e.undo();
    this.st[i] = 0;
  }

  private key(): string {
    let s = '';
    for (let i = 0; i < this.st.length; i++) if (this.st[i]) s += i.toString(36) + this.st[i];
    return s;
  }

  /** 轮到黑棋，不用想就能赢：连五、活四、连续冲四。返回几手，没有是 -1 */
  private quick(): number {
    const e = this.e;
    const five = e.fivePoints(1);
    if (five.length) {
      this.first = five[0];
      return 1;
    }
    if (e.fivePoints(2).length) return -1;
    // 有活四点时 line() 的第一手就是它
    const L = this.line();
    if (!L) return -1;
    this.first = L[0];
    return L.length;
  }

  /** quick() 算出能赢时的第一手 */
  private first = -1;

  /** line() 走过的所有点（黑棋的手和白棋被逼的应手） */
  private touched: number[] = [];

  /** 轮到黑棋：一条连续冲四（或做活四）的杀法，只记黑棋的手；没有返回 null */
  private line(): number[] | null {
    const e = this.e;
    const out: number[] = [];
    this.touched = [];
    const placed: number[] = [];
    let win = false;
    for (let step = 0; step < 24; step++) {
      const f = e.fivePoints(1);
      if (f.length) {
        out.push(f[0]);
        win = true;
        break;
      }
      const b = e.findVcf(1, 16, VCF_NODES);
      if (b < 0 || this.st[b]) break;
      this.play(b, 1);
      placed.push(b);
      out.push(b);
      if (e.fivePoints(2).length) break;
      const bf = e.fivePoints(1);
      if (bf.length >= 2) {
        out.push(bf[0]);
        win = true;
        break;
      }
      if (bf.length !== 1) break;
      this.play(bf[0], 2);
      placed.push(bf[0]);
    }
    for (let i = placed.length - 1; i >= 0; i--) this.undo(placed[i]);
    this.touched = [...placed, ...out];
    return win ? out : null;
  }

  /** 照着一条杀法再走一遍（白棋的应手重新算）：还能赢返回几手，不行返回 -1 */
  private replay(L: number[]): number {
    const e = this.e;
    const placed: number[] = [];
    let ok = -1;
    let k = 0;
    for (const b of L) {
      if (this.st[b]) break;
      const wf = e.fivePoints(2);
      if (wf.length && (wf.length > 1 || wf[0] !== b)) break;
      const five = e.fivePoints(1).includes(b);
      this.play(b, 1);
      placed.push(b);
      k++;
      if (five) {
        ok = k;
        break;
      }
      if (e.fivePoints(2).length) break;
      const bf = e.fivePoints(1);
      if (bf.length >= 2) {
        ok = k + 1;
        break;
      }
      if (bf.length !== 1) break;
      this.play(bf[0], 2);
      placed.push(bf[0]);
    }
    for (let i = placed.length - 1; i >= 0; i--) this.undo(placed[i]);
    return ok;
  }

  /** 轮到黑棋 */
  private bl(d: number): [number, number] {
    if (this.aborted || ++this.nodes > this.limit || performance.now() > this.until) {
      this.aborted = true;
      return [LOSE, -1];
    }
    const e = this.e;
    const q = this.quick();
    if (q > 0) return [q, this.first];
    if (d <= 0) return [LOSE, -1];
    const key = this.key() + 'b' + d;
    const hit = this.memo.get(key);
    if (hit !== undefined) return [hit, -1];
    const wf = e.fivePoints(2);
    if (wf.length >= 2) return [LOSE, -1];
    let cands: number[];
    if (wf.length === 1) cands = [wf[0]];
    else {
      cands = [];
      for (let i = 0; i < this.st.length; i++) if (!this.st[i] && e.flagsAt(i, 1) & (F_FOUR | F_THREE)) cands.push(i);
      // 先试最狠的：活四 / 四三 / 三三，再冲四，再活三
      const rank = (i: number) => {
        const f = e.flagsAt(i, 1);
        return f & F_WIN ? 0 : f & F_43 ? 1 : f & F_33 ? 2 : f & F_FOUR ? 3 : 4;
      };
      cands.sort((a, b) => rank(a) - rank(b));
    }
    let best: [number, number] = [LOSE, -1];
    for (const m of cands) {
      this.play(m, 1);
      // 这一手下完，白棋要是不理，黑棋能不能马上赢；不能的话这手不是威胁，不往下算
      const threat = e.fivePoints(1).length > 0 || e.threats(1).wins > 0 || e.vcfWithin(1, VCF_K, VCF_NODES);
      const r = threat ? this.wh(d - 1) : ([LOSE, -1] as [number, number]);
      this.undo(m);
      if (r[0] >= 0 && (best[0] < 0 || r[0] + 1 < best[0])) best = [r[0] + 1, m];
      if (best[0] >= 0 && best[0] <= 3) break;
      if (this.aborted) break;
    }
    if (!this.aborted) this.memo.set(key, best[0]);
    return best;
  }

  /** 轮到白棋：试遍每个空点。白棋有一手能活就是 LOSE；否则返回黑棋还要几手（白棋挑最多的）和那一手 */
  private wh(d: number): [number, number] {
    const e = this.e;
    if (e.fivePoints(2).length) return [LOSE, -1];
    const key = this.key() + '|' + d;
    const hit = this.memo.get(key);
    if (hit !== undefined && hit !== LOSE) return [hit, -1];
    if (hit === LOSE) return [LOSE, -1];
    const N = this.size;
    const later: number[] = [];
    let worst = 0;
    // 应手只从碍事的点里挑：反正怎么应都输，也别应到不相干的角落里去
    let worstMove = -1;
    let worstCand = 0;
    const take = (n: number, r: number) => {
      worst = Math.max(worst, n);
      if (n > worstCand) {
        worstCand = n;
        worstMove = r;
      }
    };
    // 白棋要是不理，黑棋怎么赢。白棋的子不在这些点所在的线上（四个方向、四格以内：连五、活四都在这个范围里），就碍不着黑棋：
    // 黑棋照样这么赢，不用一个个摆上去试。只有线上的点和白棋能冲四的点才要细算
    const fives = e.fivePoints(1);
    if (fives.length >= 2) return [1, fives[0]];
    let pass: number[] | null = null;
    let base: number[];
    let dflt: number;
    if (fives.length === 1) {
      // 黑棋冲四：白棋只能挡这一个点，别的都是马上输
      base = [];
      dflt = 1;
    } else {
      const wins: number[] = [];
      if (e.threats(1).wins > 0) for (let i = 0; i < this.st.length; i++) if (!this.st[i] && e.flagsAt(i, 1) & F_WIN) wins.push(i);
      if (wins.length) {
        base = wins;
        dflt = 2;
      } else {
        pass = this.line();
        if (!pass) return [LOSE, -1];
        base = this.touched;
        dflt = pass.length;
      }
    }
    const cand = new Set<number>(fives);
    for (const x of base) {
      const x0 = x % N;
      const y0 = Math.floor(x / N);
      for (const [dx, dy] of DIRS)
        for (let k = -4; k <= 4; k++) {
          const xx = x0 + dx * k;
          const yy = y0 + dy * k;
          if (xx >= 0 && yy >= 0 && xx < N && yy < N && !this.st[yy * N + xx]) cand.add(yy * N + xx);
        }
    }
    if (fives.length === 0) for (let i = 0; i < this.st.length; i++) if (!this.st[i] && e.flagsAt(i, 2) & F_FOUR) cand.add(i);
    for (let r = 0; r < this.st.length; r++) {
      if (!this.st[r] && !cand.has(r)) {
        worst = dflt;
        break;
      }
    }
    for (const r of cand) {
      this.play(r, 2);
      let n = -1;
      if (e.fivePoints(1).length) n = 1;
      else if (e.fivePoints(2).length === 0 && e.threats(1).wins > 0) n = 2;
      else if (pass) n = this.replay(pass);
      this.undo(r);
      if (n > 0) take(n, r);
      else later.push(r);
    }
    // 先试最可能化解的：黑棋那条杀法上的点、白棋能冲四的点
    const onLine = new Set(pass ?? []);
    const rankW = (r: number) => (onLine.has(r) ? 0 : e.flagsAt(r, 2) & F_FOUR ? 1 : e.flagsAt(r, 1) & (F_FOUR | F_THREE) ? 2 : 3);
    later.sort((a, b) => rankW(a) - rankW(b));
    for (const r of later) {
      this.play(r, 2);
      const w2 = e.fivePoints(2).length;
      const res = w2 >= 2 ? LOSE : this.bl(d)[0];
      this.undo(r);
      if (res < 0) {
        if (!this.aborted) this.memo.set(key, LOSE);
        return [LOSE, r];
      }
      take(res, r);
    }
    this.memo.set(key, worst);
    return [worst, worstMove];
  }
}
