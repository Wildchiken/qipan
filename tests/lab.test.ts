// AI 分析（自由摆棋）：不交替的局面、给 KataGo 的历史、五子棋推荐点、搜索的进展回调。

import { describe, expect, it } from 'vitest';
import { BLACK, WHITE, toIndex } from '../src/game/rules.ts';
import { PASS } from '../src/go/rules.ts';
import { goHistory, goNow, gomokuFive, nextColor, type LabResult, type Ply } from '../src/lab/state.ts';
import { analyzeLab } from '../src/lab/gomoku.ts';
import { analyzeLabGo } from '../src/go/katago/engine.ts';
import { Net } from '../src/go/katago/nn.ts';

const b = (i: number): Ply => ({ i, c: BLACK });
const w = (i: number): Ply => ({ i, c: WHITE });

describe('自由摆棋', () => {
  it('下一颗的颜色', () => {
    expect(nextColor([], 'turn')).toBe(BLACK);
    expect(nextColor([b(0)], 'turn')).toBe(WHITE);
    expect(nextColor([b(0)], 'black')).toBe(BLACK);
    expect(nextColor([], 'white')).toBe(WHITE);
  });

  it('围棋：只留下最后交替着下的一段当历史', () => {
    const plies = [b(0), b(2), w(4), b(6)];
    const a = goHistory(plies, 9, WHITE);
    expect(a.moves).toEqual([2, 4, 6]);
    expect(a.states).toHaveLength(4);
    expect(a.states[3].toMove).toBe(WHITE);
    // 换成黑接着下：没有可用的历史
    const c = goHistory(plies, 9, BLACK);
    expect(c.moves).toEqual([]);
    expect(c.states).toHaveLength(1);
    expect(c.states[0].toMove).toBe(BLACK);
    expect(c.states[0].board[6]).toBe(BLACK);
  });

  it('围棋：一直放同一种颜色也能提子；不合法的抛错', () => {
    const s = goNow([w(0), b(1), b(9)], 9, WHITE);
    expect(s.board[0]).toBe(0);
    expect(() => goNow([b(1), b(9), w(0)], 9, BLACK)).toThrow();
    expect(goNow([b(0), w(PASS), b(PASS)], 9, WHITE).passes).toBe(0);
  });

  it('五子棋：空盘推荐天元；冲四必须成五或挡住', () => {
    const quick = { timeMs: 60, maxDepth: 4 };
    expect(analyzeLab([], BLACK, () => {}, quick).picks[0].move).toBe(112);
    const row = [3, 4, 5, 6].map((x) => b(toIndex(x, 7)));
    const pos = [...row, w(toIndex(2, 7)), w(0), w(14)];
    const win = analyzeLab(pos, BLACK, () => {}, quick);
    expect(win.picks[0].move).toBe(toIndex(7, 7));
    expect(win.black).toBe(1);
    expect(analyzeLab(pos, WHITE, () => {}, quick).picks[0].move).toBe(toIndex(7, 7));
    expect(gomokuFive([...pos, b(toIndex(7, 7))])?.c).toBe(BLACK);
    expect(gomokuFive(pos)).toBeNull();
  });

  it('围棋：胜率、目差换成黑棋视角，轮到谁都一致；取消后不再回调', async () => {
    // 假网络：黑总是大优、领先 10 目
    const net = new Net(async (_s, g, _k, size) => {
      const black = g[5] < 0; // 贴子对黑是负的
      const area = size * size;
      return {
        policy: new Float32Array(area + 1),
        value: Float32Array.from(black ? [2, 0, -9] : [0, 2, -9]),
        score: Float32Array.from([0, 0, black ? 0.5 : -0.5]),
        ownership: new Float32Array(area).fill(black ? 3 : -3),
      };
    }, 7.5, () => 0);
    for (const c of [BLACK, WHITE] as const) {
      const out: LabResult[] = [];
      await analyzeLabGo(net, [b(40)], 9, c, (r) => out.push(r), { visits: 30, timeMs: 5000 });
      const r = out[out.length - 1];
      expect(r.done).toBe(true);
      expect(r.black).toBeCloseTo(0.88, 1);
      expect(r.blackLead).toBeCloseTo(10, 0);
      expect(r.own![0]).toBeGreaterThan(0.9);
      expect(r.picks[0].rate).toBeCloseTo(c === BLACK ? r.black : 1 - r.black, 5);
    }
    const none: LabResult[] = [];
    await analyzeLabGo(net, [], 9, BLACK, (r) => none.push(r), { visits: 30, timeMs: 5000, cancelled: () => true });
    expect(none).toHaveLength(0);
  });
});
