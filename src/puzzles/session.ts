// 做一道题的过程：玩家（黑）落子 → 判对错 → 白棋自动应。
// 判对错不死认一条答案：只要这一手之后还能在剩下的手数里赢（连成五 / 提掉那块棋），就算对。
// 防守题、逃子题只下一手：下完以后对方再也连续冲四杀不了 / 八手之内吃不掉那块棋，就算解开。
// 五子棋用引擎的连续冲四求解，吃子题用 capture-search；都在主线程上算，几毫秒。

import { Engine } from '../ai/engine.ts';
import { bestDefense, captureFirstMoves, captureSteps, defenderLoses } from '../go/capture-search.ts';
import { cloneGo, groupAt, isLegal, newGo, playGo, type GoState } from '../go/rules.ts';
import type { Puzzle } from './data.ts';

export interface MoveResult {
  /** right：对了还没完；solved：解开了；wrong：这一手不行（局面不变）；illegal：不能下 */
  kind: 'right' | 'solved' | 'wrong' | 'illegal';
  /** 白棋的应手；没有是 -1 */
  reply: number;
  /** 吃子题：这一手（含应手）提掉的子 */
  taken: { idx: number; color: 1 | 2 }[];
}

/** 防守题：白棋这么多手之内冲不出杀才算挡住 */
export const DEFEND_DEPTH = 10;
/** 逃子题：白棋这么多手之内吃不掉才算救出来 */
export const ESCAPE_DEPTH = 8;

export class PuzzleSession {
  readonly puzzle: Puzzle;
  /** 已经下了的手：黑、白、黑…… */
  readonly moves: number[] = [];
  private eng: Engine | null = null;
  private go: GoState | null = null;
  /** 防守、逃子题：已经下对了 */
  private saved = false;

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

  /** 还剩几手（黑棋的） */
  get left(): number {
    return this.puzzle.moves - Math.ceil(this.moves.length / 2);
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
    const reply = e.forcedReply(1);
    if (reply >= 0 && this.left >= 1) {
      e.play(reply, 2);
      if (e.vcfWithin(1, this.left)) {
        this.moves.push(reply);
        return { kind: 'right', reply, taken: [] };
      }
      e.undo();
    }
    e.undo();
    this.moves.pop();
    return { kind: 'wrong', reply: -1, taken: [] };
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
    const firsts = this.eng!.vcfFirstMoves(1, this.left);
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
