// 做一道题的过程：玩家（黑）落子 → 判对错 → 白棋自动应。
// 判对错不死认一条答案：只要这一手之后还能在剩下的手数里赢（连成五 / 提掉那块棋），就算对。
// 五子棋还认更长的必胜路（做活三、四三这些）：白棋怎么应都输就算对，见 defense()。
// 防守题、逃子题只下一手：下完以后对方再也连续冲四杀不了 / 八手之内吃不掉那块棋，就算解开。
// 五子棋用引擎的连续冲四求解，吃子题用 capture-search；都在主线程上算，几毫秒。

import { Engine } from '../ai/engine.ts';
import { STEADY } from '../ai/levels.ts';
import { Prover } from './prover.ts';
import { bestDefense, captureFirstMoves, captureSteps, defenderLoses } from '../go/capture-search.ts';
import { cloneGo, groupAt, isLegal, newGo, playGo, type GoState } from '../go/rules.ts';
import type { Puzzle } from './data.ts';

export interface MoveResult {
  /** right：对了还没完；solved：解开了；wrong：这一手不行（局面不变）；illegal：不能下 */
  kind: 'right' | 'solved' | 'wrong' | 'illegal';
  /** 五子棋：这手不是题目要的冲四，但照样必胜（比如做活三），手数要比答案多 */
  slow?: boolean;
  /** 五子棋：有威胁，但现场没算出一定赢。不撤子，白棋应一手，接着下，用棋盘说话 */
  open?: boolean;
  /** 判错时：白棋下在这里就把它化解了（给玩家看为什么不行）；没有是 undefined */
  answer?: number;
  /** 五子棋：判错是因为白棋有四没挡，下一手就连成五 */
  unblocked?: boolean;
  /** 白棋的应手；没有是 -1 */
  reply: number;
  /** 吃子题：这一手（含应手）提掉的子 */
  taken: { idx: number; color: 1 | 2 }[];
}

/** 防守题：白棋这么多手之内冲不出杀才算挡住 */
export const DEFEND_DEPTH = 10;
/** 逃子题：白棋这么多手之内吃不掉才算救出来 */
export const ESCAPE_DEPTH = 8;
/** 走了更长的必胜路以后，连续冲四最多再看几手 */
const SLOW_VCF = 6;
/** 现场判"还能不能赢"：黑棋再用几手威胁（不算最后的连续冲四）、最多看多少个局面 */
const LIVE_DEPTH = 2;
const LIVE_NODES = 150_000;
/** 现场最多算多少毫秒：算不完就按"没算出来"处理，绝不当成"不行" */
const LIVE_MS = 120;
const LIVE_VCF = 10_000;
/** 没算出必胜时替白棋应手 */
const DEFENDER = { ...STEADY, timeMs: 150, rootNoise: 0 };
/** 下错时给玩家看一手化解的应法：够用就行，别让落子卡住 */
const REFUTER = { ...DEFENDER, timeMs: 60 };

export class PuzzleSession {
  readonly puzzle: Puzzle;
  /** 已经下了的手：黑、白、黑…… */
  readonly moves: number[] = [];
  private eng: Engine | null = null;
  private go: GoState | null = null;
  /** 防守、逃子题：已经下对了 */
  private saved = false;
  /** 五子棋：走了一条比答案长、但同样必胜的路，手数不再按题目卡 */
  slow = false;

  constructor(p: Puzzle) {
    this.puzzle = p;
    if (p.game === 'gomoku') {
      this.eng = new Engine(15);
      this.eng.setStones(p.b, p.w);
    } else {
      const s = newGo(p.size);
      for (const i of p.b) s.board[i] = 1;
      for (const i of p.w) s.board[i] = 2;
      s.toMove = 1;
      this.go = s;
    }
  }

  /** 一共要下几手（黑棋的）：照题目；走了更长的必胜路就按实际的来 */
  get total(): number {
    const used = Math.ceil(this.moves.length / 2);
    return this.slow ? Math.max(this.puzzle.moves, used + (this.done ? 0 : 1)) : this.puzzle.moves;
  }

  /** 还剩几手（黑棋的） */
  get left(): number {
    return this.total - Math.ceil(this.moves.length / 2);
  }

  /** 防守题、逃子题：只下一手，挡住 / 救出来就算解开 */
  get oneMove(): boolean {
    return this.puzzle.kind === 'defend' || this.puzzle.kind === 'escape';
  }

  get done(): boolean {
    if (this.oneMove) return this.saved;
    if (this.go) return this.go.board[this.puzzle.target ?? 0] === 0;
    return this.moves.length > 0 && this.moves.length % 2 === 1 && this.fiveLast();
  }

  private fiveLast(): boolean {
    const m = this.moves[this.moves.length - 1];
    const st = this.stones();
    const N = 15;
    const x0 = m % N;
    const y0 = Math.floor(m / N);
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      let n = 1;
      for (let k = 1; ; k++) {
        const x = x0 + dx * k;
        const y = y0 + dy * k;
        if (x < 0 || y < 0 || x >= N || y >= N || st[y * N + x] !== 1) break;
        n++;
      }
      for (let k = 1; ; k++) {
        const x = x0 - dx * k;
        const y = y0 - dy * k;
        if (x < 0 || y < 0 || x >= N || y >= N || st[y * N + x] !== 1) break;
        n++;
      }
      if (n >= 5) return true;
    }
    return false;
  }

  /** 现在棋盘上的子 */
  stones(): Uint8Array {
    if (this.go) return this.go.board.slice();
    const p = this.puzzle;
    const st = new Uint8Array(p.size * p.size);
    for (const i of p.b) st[i] = 1;
    for (const i of p.w) st[i] = 2;
    this.moves.forEach((m, n) => (st[m] = n % 2 === 0 ? 1 : 2));
    return st;
  }

  /** 吃子题：要吃的那块棋现在的子 */
  targetStones(): number[] {
    if (!this.go || this.puzzle.target === undefined || !this.go.board[this.puzzle.target]) return [];
    return groupAt(this.go.board, this.go.size, this.puzzle.target).stones;
  }

  /** 围棋：现在的局面（问"这里为什么不能下"用） */
  get goState(): GoState | null {
    return this.go;
  }

  /** 空着却不能下的点（围棋的自杀、打劫） */
  illegal(): number[] {
    const s = this.go;
    return s ? [...s.board.keys()].filter((i) => !s.board[i] && !isLegal(s, i)) : [];
  }

  canPlay(idx: number): boolean {
    if (this.go) return isLegal(this.go, idx);
    return this.stones()[idx] === 0;
  }

  play(idx: number): MoveResult {
    const none: MoveResult = { kind: 'illegal', reply: -1, taken: [] };
    if (this.done || this.left <= 0 || !this.canPlay(idx)) return none;
    if (this.puzzle.kind === 'defend') return this.playDefend(idx);
    if (this.puzzle.kind === 'escape') return this.playEscape(idx);
    return this.go ? this.playGo(idx) : this.playGomoku(idx);
  }

  private playDefend(idx: number): MoveResult {
    const e = this.eng!;
    e.play(idx, 1);
    if (!e.vcfWithin(2, DEFEND_DEPTH, 200_000)) {
      this.moves.push(idx);
      this.saved = true;
      return { kind: 'solved', reply: -1, taken: [] };
    }
    const answer = e.vcfFirstMoves(2, Math.max(1, e.vcfSteps(2, DEFEND_DEPTH, 200_000)), 200_000)[0];
    e.undo();
    return { kind: 'wrong', reply: -1, taken: [], answer };
  }

  private playEscape(idx: number): MoveResult {
    const t = this.puzzle.target!;
    const next = cloneGo(this.go!);
    const taken: MoveResult['taken'] = playGo(next, idx).map((i) => ({ idx: i, color: 2 as const }));
    const lost = next.board[t] ? captureSteps(next, t, ESCAPE_DEPTH, 80_000) : 0;
    if (lost >= 0) return { kind: 'wrong', reply: -1, taken: [], answer: lost ? captureFirstMoves(next, t, lost)[0] : undefined };
    this.commitGo(next, idx);
    this.saved = true;
    return { kind: 'solved', reply: -1, taken };
  }

  private playGomoku(idx: number): MoveResult {
    const e = this.eng!;
    e.play(idx, 1);
    this.moves.push(idx);
    if (this.fiveLast()) return { kind: 'solved', reply: -1, taken: [] };
    // 白棋有四没挡：白棋直接连五，这手不行
    const lost = e.fivePoints(2).length > 0;
    const reply = lost ? -1 : e.forcedReply(1);
    if (reply >= 0 && (this.slow || this.left >= 1)) {
      e.play(reply, 2);
      if (this.slow ? e.vcfWithin(1, SLOW_VCF, LIVE_VCF) : e.vcfWithin(1, this.left)) {
        this.moves.push(reply);
        return { kind: 'right', reply, taken: [] };
      }
      e.undo();
    }
    // 不是题目要的那种连续冲四，但白棋怎么应黑棋都赢（比如做出活三、四三）：一样算对，
    // 白棋按最顽强的方式应，接着下；只是手数比答案多
    const def = lost ? -1 : this.defense(idx);
    if (def >= 0) {
      this.slow = true;
      e.play(def, 2);
      this.moves.push(def);
      return { kind: 'right', reply: def, taken: [], slow: true };
    }
    // 第一手离线深搜过，不在表里就是真的赢不了；后面的手现场算不深，"没算出能赢"不等于"不行"：
    // 只要这手还有威胁（白棋不理就输），就不撤子，白棋应一手接着下
    if (!lost && this.puzzle.alt && (this.moves.length > 1 || this.unsettled(idx)) && this.threatens()) {
      const w = reply >= 0 ? reply : this.refute >= 0 ? this.refute : e.choose(2, DEFENDER, () => 0.5);
      if (w >= 0) {
        this.slow = true;
        e.play(w, 2);
        this.moves.push(w);
        return { kind: 'right', reply: w, taken: [], slow: true, open: true };
      }
    }
    const answer = lost ? e.fivePoints(2)[0] : reply >= 0 ? reply : this.refute >= 0 ? this.refute : e.choose(2, REFUTER, () => 0.5);
    e.undo();
    this.moves.pop();
    return { kind: 'wrong', reply: -1, taken: [], unblocked: lost, answer: answer >= 0 ? answer : undefined };
  }

  /**
   * 黑棋刚下完、轮到白棋：白棋不管怎么应都输的话，返回最顽强的那一手；白棋有一手能化解返回 -1。
   * 第一手查离线算好的表（scripts/puzzles/gen-gomoku-alts.ts，搜得更深）；之后局面已经很紧，现场算。
   */
  private defense(idx: number): number {
    this.refute = -1;
    if (this.moves.length === 1) {
      const hit = this.puzzle.alt?.find(([m]) => m === idx);
      if (hit && hit.length > 1) return hit[1];
      if (this.deepChecked(idx)) return -1;
    }
    const [n, w] = new Prover(this.eng!, this.stones(), LIVE_NODES, LIVE_MS).white(LIVE_DEPTH);
    if (n >= 0) return w;
    this.refute = w;
    return -1;
  }

  /** 现场搜到的、白棋最可能化解的那一手 */
  private refute = -1;

  /** 第一手离线没算完，表里只记了落点 */
  private unsettled(idx: number): boolean {
    return !!this.puzzle.alt?.some((a) => a[0] === idx && a.length === 1);
  }

  /** 第一手、又在题面棋子两格以内：离线深搜过，表说了算 */
  private deepChecked(idx: number): boolean {
    const { alt, b, w, size } = this.puzzle;
    if (!alt || this.moves.length !== 1 || this.unsettled(idx)) return false;
    return [...b, ...w].some((i) => Math.abs((i % size) - (idx % size)) <= 2 && Math.abs(Math.floor(i / size) - Math.floor(idx / size)) <= 2);
  }

  /** 白棋要是不理，黑棋马上能赢 */
  private threatens(): boolean {
    const e = this.eng!;
    return e.fivePoints(1).length > 0 || e.threats(1).wins > 0 || e.vcfWithin(1, SLOW_VCF, LIVE_VCF);
  }

  private playGo(idx: number): MoveResult {
    const s = this.go!;
    const t = this.puzzle.target!;
    const next = cloneGo(s);
    const taken: MoveResult['taken'] = playGo(next, idx).map((i) => ({ idx: i, color: 2 as const }));
    if (next.board[t] === 0) {
      this.commitGo(next, idx);
      return { kind: 'solved', reply: -1, taken };
    }
    const left = this.left - 1;
    if (left <= 0 || !defenderLoses(next, t, left)) {
      const answer = bestDefense(next, t, Math.max(2, left));
      return { kind: 'wrong', reply: -1, taken: [], answer: answer >= 0 ? answer : undefined };
    }
    const reply = bestDefense(next, t, left);
    this.commitGo(next, idx);
    if (reply < 0) {
      // 白棋无处可应：轮回黑棋
      next.toMove = 1;
      this.moves.push(-1);
      return { kind: 'right', reply: -1, taken };
    }
    const after = cloneGo(next);
    for (const i of playGo(after, reply)) taken.push({ idx: i, color: 1 });
    this.go = after;
    this.moves.push(reply);
    return { kind: 'right', reply, taken };
  }

  private commitGo(next: GoState, idx: number): void {
    this.go = next;
    this.moves.push(idx);
  }

  /** 下一手的正解（提示用）；没有返回 -1 */
  hint(): number {
    if (this.done || this.left <= 0) return -1;
    if (this.oneMove) return this.puzzle.line[0] ?? -1;
    if (this.go) return captureFirstMoves(this.go, this.puzzle.target!, this.left)[0] ?? -1;
    const e = this.eng!;
    const firsts = this.slow ? this.slowVcf() : e.vcfFirstMoves(1, this.left);
    if (this.slow && !firsts.length) {
      // 走了更长的路：白棋冲四了先挡；没有冲四杀就提示能做活四的点
      const block = e.fivePoints(2);
      if (block.length) return block[0];
      if (this.moves.length === 2) {
        const known = this.puzzle.alt?.find(([m, w]) => m === this.moves[0] && w === this.moves[1])?.[2];
        if (known !== undefined) return known;
      }
      return new Prover(e, this.stones(), LIVE_NODES, LIVE_MS * 5).black(LIVE_DEPTH + 1)[1];
    }
    // 和题目给的那条正解一致的优先（看答案时走法和题解一样）
    const fromLine = this.puzzle.line[this.moves.length];
    return firsts.includes(fromLine) ? fromLine : (firsts[0] ?? -1);
  }

  /** 走了更长的路以后的连续冲四第一手 */
  private slowVcf(): number[] {
    const e = this.eng!;
    const win = e.fivePoints(1);
    if (win.length) return win;
    for (let k = 2; k <= SLOW_VCF; k++) {
      if (!e.vcfWithin(1, k, LIVE_VCF)) continue;
      return e.vcfFirstMoves(1, k, LIVE_VCF);
    }
    return [];
  }

  /** 最后一手的棋子是谁的、在哪（画"最后一手"标记用） */
  get last(): number {
    for (let i = this.moves.length - 1; i >= 0; i--) if (this.moves[i] >= 0) return this.moves[i];
    return -1;
  }
}
