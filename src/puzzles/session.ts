// 做一道题的过程：玩家（黑）落子 → 判对错 → 白棋自动应。
// 判对错不死认一条答案：只要这一手之后还能在剩下的手数里赢（连成五 / 提掉那块棋），就算对。
// 防守题、逃子题只下一手：下完以后对方再也连续冲四杀不了 / 八手之内吃不掉那块棋，就算解开。
// 五子棋用引擎的连续冲四求解，吃子题用 capture-search；都在主线程上算，几毫秒。

import { Engine, F_WIN } from '../ai/engine.ts';
import { bestDefense, captureFirstMoves, captureSteps, defenderLoses } from '../go/capture-search.ts';
import { cloneGo, groupAt, isLegal, newGo, playGo, type GoState } from '../go/rules.ts';
import type { Puzzle } from './data.ts';

export interface MoveResult {
  /** right：对了还没完；solved：解开了；wrong：这一手不行（局面不变）；illegal：不能下 */
  kind: 'right' | 'solved' | 'wrong' | 'illegal';
  /** 五子棋：这手不是题目要的冲四，但照样必胜（比如做活三），手数要比答案多 */
  slow?: boolean;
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
/** 判"白棋还能不能化解"时，白棋连续冲四最多往下看几回 */
const WHITE_FOURS = 3;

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
    e.undo();
    return { kind: 'wrong', reply: -1, taken: [] };
  }

  private playEscape(idx: number): MoveResult {
    const t = this.puzzle.target!;
    const next = cloneGo(this.go!);
    const taken: MoveResult['taken'] = playGo(next, idx).map((i) => ({ idx: i, color: 2 as const }));
    if (!next.board[t] || captureSteps(next, t, ESCAPE_DEPTH, 80_000) >= 1) return { kind: 'wrong', reply: -1, taken: [] };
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
      if (e.vcfWithin(1, this.slow ? SLOW_VCF : this.left)) {
        this.moves.push(reply);
        return { kind: 'right', reply, taken: [] };
      }
      e.undo();
    }
    // 不是题目要的那种连续冲四，但白棋怎么应黑棋都赢（比如做出活三、四三）：一样算对，
    // 白棋按最顽强的方式应，接着下；只是手数比答案多
    const def = lost ? -1 : this.defense();
    if (def >= 0) {
      this.slow = true;
      e.play(def, 2);
      this.moves.push(def);
      return { kind: 'right', reply: def, taken: [], slow: true };
    }
    e.undo();
    this.moves.pop();
    return { kind: 'wrong', reply: -1, taken: [] };
  }

  /**
   * 黑棋刚下完、轮到白棋：白棋不管怎么应都输的话，返回最顽强的那一手（黑棋要多下几手才赢的）；
   * 白棋有一手能化解就返回 -1。
   * "输"：白棋应完以后，黑棋有连续冲四杀，或者能直接做出活四 / 双四（白棋又没有四可冲）；
   * 白棋冲四，黑棋只能挡，挡完白棋再接着找，最多往下看 WHITE_FOURS 回。
   */
  private defense(): number {
    const e = this.eng!;
    // 黑棋这手下完连威胁都没有（没有四、做不出活四、也没有冲四杀）：白棋随便下哪都行，不用一个个试
    if (!e.fivePoints(1).length && !e.threats(1).wins && !e.vcfWithin(1, SLOW_VCF, 60_000)) return -1;
    const st = this.stones();
    let best = -1;
    let bestScore = -1;
    for (let r = 0; r < st.length; r++) {
      if (st[r]) continue;
      const sc = this.whiteTry(r, st, WHITE_FOURS);
      if (sc < 0) return -1;
      // 一样顽强的，挑离黑棋刚下那手近的：像人挡的位置
      const last = this.moves[this.moves.length - 1];
      const N = this.puzzle.size;
      const dist = Math.max(Math.abs((r % N) - (last % N)), Math.abs(Math.floor(r / N) - Math.floor(last / N)));
      const score = sc * 100 - dist;
      if (score > bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }

  /** 白棋下 r：白棋能活下来返回 -1；否则返回黑棋还要几手才赢（白棋挑大的） */
  private whiteTry(r: number, st: Uint8Array, depth: number): number {
    const e = this.eng!;
    if (e.fivePoints(2).includes(r)) return -1;
    e.play(r, 2);
    st[r] = 2;
    let out: number;
    const wf = e.fivePoints(2);
    if (e.fivePoints(1).length) out = 1;
    else if (wf.length >= 2) out = -1;
    else if (wf.length === 1) {
      // 白棋冲四：黑棋只能挡，挡完白棋再找
      if (depth <= 0) out = -1;
      else {
        const q = wf[0];
        e.play(q, 1);
        st[q] = 1;
        out = 0;
        for (let r2 = 0; r2 < st.length && out >= 0; r2++) {
          if (st[r2]) continue;
          const sc = this.whiteTry(r2, st, depth - 1);
          out = sc < 0 ? -1 : Math.max(out, sc + 1);
        }
        e.undo();
        st[q] = 0;
      }
    } else if (e.threats(1).wins > 0) out = 2;
    else {
      out = -1;
      for (let k = 2; k <= SLOW_VCF; k++) {
        if (e.vcfWithin(1, k, 60_000)) {
          out = k;
          break;
        }
      }
    }
    e.undo();
    st[r] = 0;
    return out;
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
    if (left <= 0 || !defenderLoses(next, t, left)) return { kind: 'wrong', reply: -1, taken: [] };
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
    const firsts = e.vcfFirstMoves(1, this.slow ? SLOW_VCF : this.left);
    if (this.slow && !firsts.length) {
      // 走了更长的路：白棋冲四了先挡；没有冲四杀就提示能做活四的点
      const block = e.fivePoints(2);
      if (block.length) return block[0];
      const st = this.stones();
      for (let i = 0; i < st.length; i++) if (!st[i] && e.flagsAt(i, 1) & F_WIN) return i;
    }
    // 和题目给的那条正解一致的优先（看答案时走法和题解一样）
    const fromLine = this.puzzle.line[this.moves.length];
    return firsts.includes(fromLine) ? fromLine : (firsts[0] ?? -1);
  }

  /** 最后一手的棋子是谁的、在哪（画"最后一手"标记用） */
  get last(): number {
    for (let i = this.moves.length - 1; i >= 0; i--) if (this.moves[i] >= 0) return this.moves[i];
    return -1;
  }
}
