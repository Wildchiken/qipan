// 完整围棋的电脑：KataGo 网络 + 蒙特卡洛树搜索（PUCT），以及几档"手下留情"的弱化下法。
//
// 搜索里每个节点存"轮到下的一方"的平均得分（效用 = 胜负 + 一点目差），子节点对父节点取负。
// 双方连着停一手就终局：终局时按网络估计的每个点归属数子，不用再问网络。

import { cloneGo, PASS, playGo, type GoState } from '../rules.ts';
import type { Net, NetEval } from './nn.ts';

export interface SearchOptions {
  /** 最多搜几次（每次一个新局面要跑一遍网络） */
  visits: number;
  /** 最多想多久（毫秒） */
  timeMs: number;
  /** 想到一半要停：返回 true 就停 */
  cancelled?: () => boolean;
  /** 边想边报进展（AI 分析用），大约每 everyMs 一次 */
  onUpdate?: (top: Candidate[], visits: number) => void;
  everyMs?: number;
  /** 隔一会儿让出线程，好收到"取消" */
  breathe?: () => Promise<void>;
}

/** 根节点上的一手：都是轮到下的一方的视角 */
export interface Candidate {
  move: number;
  visits: number;
  winProb: number;
  lead: number;
}

export interface Choice {
  move: number;
  /** 下完这一手，电脑认为自己的胜率 */
  winProb: number;
  /** 电脑领先几子 */
  lead: number;
  visits: number;
  /** 当前局面网络的估计（数子时用） */
  root: NetEval;
  /** 想得最多的几手 */
  top: Candidate[];
}

const CPUCT = 1.1;
const FPU_REDUCTION = 0.2;
/** 效用里目差占多少：领先越多越好，但不为多赢一点冒险 */
function utility(value: number, lead: number, area: number): number {
  return value + 0.2 * Math.tanh(lead / (0.6 * Math.sqrt(area)));
}

interface Node {
  move: number;
  prior: number;
  n: number;
  /** 轮到这个节点下棋的一方的效用总和 */
  w: number;
  /** 同一视角的胜负（−1…1）和目差总和：给人看的胜率、领先几目 */
  v: number;
  l: number;
  state?: GoState;
  eval?: NetEval;
  children?: Node[];
  terminal?: Value;
}

/** 一次评估：u 是搜索用的效用，v 胜负，l 领先几目 */
interface Value {
  u: number;
  v: number;
  l: number;
}

export class Search {
  private readonly net: Net;

  constructor(net: Net) {
    this.net = net;
  }

  /** 从 states/moves 的最后局面出发搜一手 */
  async choose(states: readonly GoState[], moves: readonly number[], opt: SearchOptions): Promise<Choice> {
    const s = states[states.length - 1];
    const area = s.size * s.size;
    const root: Node = { move: NaN, prior: 1, n: 0, w: 0, v: 0, l: 0, state: s };
    const t0 = Date.now();
    // 一条从根到当前节点的局面和着法（网络要看最近几手）
    const baseStates = states.slice(-3);
    const baseMoves = moves.slice(-5);

    const expand = async (node: Node, pathStates: GoState[], pathMoves: number[]): Promise<Value> => {
      const ev = await this.net.evaluate(pathStates, pathMoves);
      node.eval = ev;
      node.children = [];
      for (let i = 0; i <= area; i++) {
        if (ev.policy[i] <= 0) continue;
        node.children.push({ move: i === area ? PASS : i, prior: ev.policy[i], n: 0, w: 0, v: 0, l: 0 });
      }
      node.children.sort((a, b) => b.prior - a.prior);
      return { u: utility(ev.value, ev.lead, area), v: ev.value, l: ev.lead };
    };

    const terminalValue = (st: GoState, parentEval: NetEval | undefined): Value => {
      // 终局：按父节点（对方视角）的归属估计数子，换成现在轮到的一方
      let mine = 0;
      const pla = st.toMove;
      for (let i = 0; i < area; i++) {
        const c = st.board[i];
        // 父节点的 ownership 是父节点轮到下的一方（= 对方）的视角
        const own = parentEval ? -parentEval.ownership[i] : c === pla ? 1 : c ? -1 : 0;
        mine += own > 0 ? 1 : own < 0 ? -1 : 0;
      }
      const margin = mine + (pla === 2 ? 7.5 : -7.5);
      const v = margin > 0 ? 1 : margin < 0 ? -1 : 0;
      return { u: utility(v, margin, area), v, l: margin };
    };

    const select = (node: Node): Node => {
      const sqrtN = Math.sqrt(Math.max(1, node.n));
      let visitedPolicy = 0;
      for (const c of node.children!) if (c.n) visitedPolicy += c.prior;
      const parentQ = node.n ? node.w / node.n : 0;
      const fpu = parentQ - FPU_REDUCTION * Math.sqrt(visitedPolicy);
      let best = node.children![0];
      let bestScore = -Infinity;
      for (const c of node.children!) {
        const q = c.n ? -c.w / c.n : fpu;
        const score = q + (CPUCT * c.prior * sqrtN) / (1 + c.n);
        if (score > bestScore) {
          bestScore = score;
          best = c;
        }
      }
      return best;
    };

    const playout = async (): Promise<void> => {
      const path: Node[] = [root];
      const pStates = [...baseStates];
      const pMoves = [...baseMoves];
      let node = root;
      let value: Value;
      for (;;) {
        if (node.terminal !== undefined) {
          value = node.terminal;
          break;
        }
        if (!node.children) {
          value = await expand(node, pStates, pMoves);
          break;
        }
        const child = select(node);
        if (!child.state) {
          const u = cloneGo(node.state!);
          playGo(u, child.move);
          child.state = u;
          if (u.passes >= 2) child.terminal = terminalValue(u, node.eval);
        }
        path.push(child);
        pStates.push(child.state);
        if (pStates.length > 3) pStates.shift();
        pMoves.push(child.move);
        if (pMoves.length > 5) pMoves.shift();
        node = child;
      }
      // 往回传：每往上一层换一次视角
      for (let k = path.length - 1; k >= 0; k--) {
        path[k].n++;
        path[k].w += value.u;
        path[k].v += value.v;
        path[k].l += value.l;
        value = { u: -value.u, v: -value.v, l: -value.l };
      }
    };

    // 根节点先展开，再按次数和时间搜
    await playout();
    const top = (): Candidate[] =>
      root
        .children!.filter((c) => c.n)
        .sort((a, b) => b.n - a.n || b.prior - a.prior)
        .slice(0, 5)
        .map((c) => ({ move: c.move, visits: c.n, winProb: (1 - c.v / c.n) / 2, lead: -c.l / c.n }));
    let told = t0;
    let breath = t0;
    while (root.n < opt.visits && Date.now() - t0 < opt.timeMs && !opt.cancelled?.()) {
      await playout();
      const now = Date.now();
      if (opt.breathe && now - breath >= 30) {
        await opt.breathe();
        breath = Date.now();
      }
      if (opt.onUpdate && now - told >= (opt.everyMs ?? 300) && !opt.cancelled?.()) {
        told = now;
        opt.onUpdate(top(), root.n);
      }
    }
    // 只有一个子节点被访问过也照样选访问最多的
    let best = root.children![0];
    for (const c of root.children!) if (c.n > best.n || (c.n === best.n && c.prior > best.prior)) best = c;
    const q = best.n ? -best.w / best.n : root.eval!.value;
    return {
      move: best.move,
      winProb: Math.max(0, Math.min(1, (q + 1) / 2)),
      lead: root.eval!.lead,
      visits: root.n,
      root: root.eval!,
      top: top(),
    };
  }
}

/**
 * 不搜索、只看网络的第一感：按落子概率抽一手。temperature 越大越随意（越弱），
 * minProb 以下的点不考虑（免得下出完全没道理的棋）。
 */
export function samplePolicy(ev: NetEval, size: number, temperature: number, minProb: number, random: () => number): number {
  const area = size * size;
  const w = new Float64Array(area + 1);
  let top = 0;
  for (let i = 0; i <= area; i++) if (ev.policy[i] > ev.policy[top]) top = i;
  let sum = 0;
  for (let i = 0; i <= area; i++) {
    const p = ev.policy[i];
    if (p < minProb && i !== top) continue;
    w[i] = Math.pow(p, 1 / temperature);
    sum += w[i];
  }
  let r = random() * sum;
  for (let i = 0; i <= area; i++) {
    r -= w[i];
    if (r <= 0 && w[i] > 0) return i === area ? PASS : i;
  }
  return top === area ? PASS : top;
}
