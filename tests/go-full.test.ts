// 完整围棋：停一手、数子、死子；分享链接；KataGo 特征（征子、本身活的地）；搜索（假网络）。

import { describe, expect, it } from 'vitest';
import { BLACK, WHITE } from '../src/game/rules.ts';
import { KOMI, PASS, bothPassed, countArea, isGoCfg, newGo, playGo, replayGo, scoreResult, toggleDead, type GoState } from '../src/go/rules.ts';
import { decodeGame, encodeGame } from '../src/game/share-code.ts';
import { calculateArea, encode, ladderCaptured, ladderWorkingMoves, symmetryMap } from '../src/go/katago/features.ts';
import { Net, type RawOut } from '../src/go/katago/nn.ts';
import { Search } from '../src/go/katago/search.ts';
import { chooseMove } from '../src/go/katago/engine.ts';

const N = 9;
const P = (x: number, y: number) => y * N + x;

function setup(b: [number, number][], w: [number, number][], toMove = BLACK as 1 | 2): GoState {
  const s = newGo(N);
  for (const [x, y] of b) s.board[P(x, y)] = BLACK;
  for (const [x, y] of w) s.board[P(x, y)] = WHITE;
  s.toMove = toMove;
  return s;
}

describe('完整围棋规则', () => {
  it('只有完整围棋用 9/13/19 路、目标 0', () => {
    expect(isGoCfg({ size: 19, target: 0 })).toBe(true);
    expect(isGoCfg({ size: 13, target: 0 })).toBe(true);
    expect(isGoCfg({ size: 9, target: 0 })).toBe(true);
    expect(isGoCfg({ size: 7, target: 0 })).toBe(false);
    expect(isGoCfg({ size: 19, target: 3 })).toBe(false);
    expect(isGoCfg({ size: 7, target: 3 })).toBe(true);
  });

  it('停一手换人、清掉打劫；连着停两手终局；落子后重新计', () => {
    const s = newGo(N);
    playGo(s, P(4, 4));
    playGo(s, PASS);
    expect(s.toMove).toBe(BLACK);
    expect(s.passes).toBe(1);
    expect(bothPassed(s)).toBe(false);
    playGo(s, P(3, 3));
    expect(s.passes).toBe(0);
    playGo(s, PASS);
    playGo(s, PASS);
    expect(bothPassed(s)).toBe(true);
    expect(replayGo([P(4, 4), PASS, PASS], N).last).toBe(PASS);
  });

  it('数子：子加围住的空，减去贴目', () => {
    // 黑占左边 4 列（第 4 列是墙），白占右边 4 列（第 5 列是墙）
    const b: [number, number][] = [];
    const w: [number, number][] = [];
    for (let y = 0; y < N; y++) {
      b.push([3, y]);
      w.push([5, y]);
    }
    const s = setup(b, w);
    const c = countArea(s.board, N, [], KOMI);
    // 黑：0–3 列 36 点；白：5–8 列 36 点；第 4 列两边都挨着，不算
    expect(c.black).toBe(36);
    expect(c.white).toBe(36);
    expect(c.margin).toBe(-KOMI);
    expect(scoreResult(c)).toEqual({ winner: WHITE, reason: 'score', margin: KOMI });
    expect(c.owner[P(4, 0)]).toBe(0);
    expect(c.owner[P(0, 0)]).toBe(BLACK);
  });

  it('死子拿掉后，那里算对方的地', () => {
    const b: [number, number][] = [];
    const w: [number, number][] = [[1, 1], [1, 2]];
    for (let y = 0; y < N; y++) b.push([4, y]);
    const s = setup(b, w);
    const alive = countArea(s.board, N, []);
    expect(alive.owner[P(0, 0)]).toBe(0);
    const dead = toggleDead(s.board, N, new Set(), P(1, 1));
    expect([...dead].sort((a, c) => a - c)).toEqual([P(1, 1), P(1, 2)]);
    const c = countArea(s.board, N, dead);
    expect(c.black).toBe(N * N);
    expect(c.owner[P(1, 1)]).toBe(BLACK);
    // 再点一下改回活子
    expect(toggleDead(s.board, N, dead, P(1, 2)).size).toBe(0);
  });
});

describe('完整围棋的分享链接', () => {
  it('19 路、停一手、死子都能存进链接再解出来', () => {
    const moves = [P(2, 2), 360, PASS, 300, PASS, PASS];
    const board = replayGo(moves, 19).board;
    expect(board[360]).toBe(WHITE);
    const result = scoreResult(countArea(board, 19, [360], KOMI));
    const code = encodeGame({ moves, result, black: '甲', white: null, date: Date.now(), go: { size: 19, target: 0 }, dead: [360] });
    const g = decodeGame(code)!;
    expect(g.moves).toEqual(moves);
    expect(g.go).toEqual({ size: 19, target: 0 });
    expect(g.dead).toEqual([360]);
    expect(g.result).toEqual(result);
    expect(g.black).toBe('甲');
  });

  it('认输的完整围棋', () => {
    const code = encodeGame({ moves: [P(4, 4)], result: { winner: BLACK, reason: 'resign' }, black: null, white: null, date: Date.now(), go: { size: 9, target: 0 } });
    expect(decodeGame(code)?.result).toEqual({ winner: BLACK, reason: 'resign' });
  });

  it('死子必须是棋盘上有的子', () => {
    const code = encodeGame({ moves: [P(4, 4)], result: { winner: BLACK, reason: 'score', margin: 1 }, black: null, white: null, date: Date.now(), go: { size: 9, target: 0 }, dead: [P(0, 0)] });
    expect(decodeGame(code)).toBeNull();
  });
});

describe('KataGo 输入特征', () => {
  it('征子：白一子被征吃；有引征就吃不掉', () => {
    // 白 (2,2)，黑 (1,2)(2,1)(3,1)... 经典征子形：白只剩 (3,2) 一口气方向
    const b: [number, number][] = [[2, 1], [1, 2], [3, 3]];
    const s = setup(b, [[2, 2]], WHITE);
    // 白两口气 (3,2)(2,3)；黑先在 (3,2) 或 (2,3) 叫吃可以征死
    const working = ladderWorkingMoves({ ...s, toMove: BLACK }, P(2, 2));
    expect(working.length).toBeGreaterThan(0);
    // 右下角放一个白子引征
    const s2 = setup(b, [[2, 2], [7, 7]], WHITE);
    s2.board[P(7, 6)] = WHITE;
    s2.board[P(6, 7)] = WHITE;
    const w2 = ladderWorkingMoves({ ...s2, toMove: BLACK }, P(2, 2));
    expect(w2.length).toBeLessThanOrEqual(working.length);
  });

  it('一口气的子被征：轮到对方吃', () => {
    // 白 (2,2) 只剩 (2,3) 一口气；长出去只有两口气，一路被征到左下角
    const s = setup([[2, 1], [1, 2], [3, 2], [3, 3]], [[2, 2]], WHITE);
    expect(ladderCaptured(s, P(2, 2), true)).toBe(true);
    // 征子路上有白子接应，征子不成立
    const s2 = setup([[2, 1], [1, 2], [3, 2], [3, 3]], [[2, 2], [1, 4], [1, 5], [0, 4]], WHITE);
    expect(ladderCaptured(s2, P(2, 2), true)).toBe(false);
  });

  it('两眼活棋：本身活，地盘算它的', () => {
    // 黑在左上角做两只眼：(0,0) 和 (2,0) 是眼
    const b: [number, number][] = [[1, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1]];
    const s = setup(b, [[8, 8]]);
    const area = calculateArea(s);
    expect(area[P(0, 0)]).toBe(BLACK);
    expect(area[P(2, 0)]).toBe(BLACK);
    expect(area[P(1, 0)]).toBe(BLACK);
  });

  it('编码：22 层 + 19 个全局值，贴目从白方看是正的', () => {
    const s = newGo(N);
    const { spatial, global } = encode([s], [], KOMI);
    expect(spatial.length).toBe(22 * N * N);
    expect(global.length).toBe(19);
    // 第 0 层全是 1（都在棋盘上）
    for (let i = 0; i < N * N; i++) expect(spatial[i]).toBe(1);
    // 黑先：自己的贴目是 −7.5
    expect(global[5]).toBeCloseTo(-KOMI / 20);
  });

  it('八种对称变换都是一一对应', () => {
    for (let sym = 0; sym < 8; sym++) {
      const m = symmetryMap(N, sym);
      expect(new Set(m).size).toBe(N * N);
    }
  });
});

/** 假网络：只喜欢天元，胜负五五开 */
function fakeNet(size: number): Net {
  const area = size * size;
  const center = Math.floor(area / 2);
  const run = async (): Promise<RawOut> => {
    const policy = new Float32Array(area + 1).fill(-5);
    policy[center] = 5;
    return { policy, value: new Float32Array([0, 0, -10]), score: new Float32Array(4), ownership: new Float32Array(area) };
  };
  return new Net(run, KOMI, () => 0.5);
}

describe('电脑（假网络）', () => {
  it('搜索选概率最高的点', async () => {
    const net = fakeNet(N);
    const c = await new Search(net).choose([newGo(N)], [], { visits: 30, timeMs: 5000 });
    expect(c.move).toBe(P(4, 4));
    expect(c.visits).toBeGreaterThan(1);
  });

  it('天元被占了就不会选那里；四档都能下出合法的一手', async () => {
    const net = fakeNet(N);
    for (const level of [1, 2, 3, 4] as const) {
      const r = await chooseMove(net, [P(4, 4)], N, level, () => 0.3);
      expect(r.move).not.toBe(P(4, 4));
      expect(r.move === PASS || (r.move >= 0 && r.move < N * N)).toBe(true);
    }
  });

  it('取消后马上停', async () => {
    const net = fakeNet(N);
    const c = await new Search(net).choose([newGo(N)], [], { visits: 100000, timeMs: 60000, cancelled: () => true });
    expect(c.visits).toBeLessThan(5);
  });
});

describe('完整围棋复盘', async () => {
  const { noteFor, tallyGo, moverOf } = await import('../src/go/analysis.ts');
  const { analyzeStep, statesOf } = await import('../src/go/katago/engine.ts');
  const step = (k: number, black: number, best: number, bestP = 0.2) => ({ k, black, blackLead: 0, best, bestP });

  it('胜率掉得多是恶手，掉一些是疑问手，下在不显然的首选上是好棋', () => {
    const moves = [P(2, 2), P(6, 6), P(4, 4), P(5, 5), P(3, 3), P(6, 3), P(3, 5), P(5, 3)];
    // 黑下第 1 手：黑胜率 0.6 → 0.3，首选不是这里
    expect(noteFor(moves, 0, step(0, 0.6, P(4, 4)), step(1, 0.3, -1)).tag).toBe('bad');
    // 白下第 2 手：白胜率 0.7 → 0.6
    expect(noteFor(moves, 1, step(1, 0.3, P(5, 5)), step(2, 0.4, -1)).tag).toBe('dubious');
    // 黑下在首选上（开局几手不算）
    expect(noteFor(moves, 2, step(2, 0.4, P(4, 4)), step(3, 0.45, -1), N).tag).toBe('');
    expect(noteFor(moves, 7, step(7, 0.6, P(5, 3)), step(8, 0.62, -1), N).tag).toBe('good');
    // 首选太明显（概率高）不算好棋
    expect(noteFor(moves, 7, step(7, 0.6, P(5, 3), 0.8), step(8, 0.62, -1), N).tag).toBe('');
    // 已经输定的一方再掉一点不算
    expect(noteFor(moves, 0, step(0, 0.04, P(4, 4)), step(1, 0.01, -1)).tag).toBe('');
    expect(moverOf(1)).toBe(WHITE);
  });

  it('按颜色统计', () => {
    const moves = [P(2, 2), P(6, 6)];
    const a = { v: 1 as const, size: N, start: 0.5, startLead: 0, notes: [noteFor(moves, 0, step(0, 0.6, P(4, 4)), step(1, 0.3, -1)), noteFor(moves, 1, step(1, 0.3, P(5, 5)), step(2, 0.4, -1))] };
    expect(tallyGo(a, BLACK)).toEqual({ good: 0, dubious: 0, bad: 1 });
    expect(tallyGo(a, WHITE)).toEqual({ good: 0, dubious: 1, bad: 0 });
  });

  it('逐局面估计：胜率换算成黑的角度，首选取概率最大的点', async () => {
    const area = N * N;
    // 假网络：总说轮到的一方胜率 0.8，最想下天元
    const run = async (): Promise<RawOut> => {
      const policy = new Float32Array(area + 1).fill(-5);
      policy[P(4, 4)] = 5;
      return { policy, value: new Float32Array([Math.log(4), 0, -20]), score: new Float32Array([0, 0, 0.1, 0]), ownership: new Float32Array(area) };
    };
    const net = new Net(run, KOMI, () => 0);
    const moves = [P(2, 2)];
    const states = statesOf(moves, N);
    const s0 = await analyzeStep(net, states, moves, 0);
    const s1 = await analyzeStep(net, states, moves, 1);
    expect(s0.black).toBeCloseTo(0.8, 2);
    expect(s1.black).toBeCloseTo(0.2, 2);
    expect(s0.best).toBe(P(4, 4));
    expect(s1.blackLead).toBeCloseTo(-2, 5);
  });
});
