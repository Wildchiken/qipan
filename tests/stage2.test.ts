import { describe, expect, it } from 'vitest';
import { decodeGame, encodeGame } from '../src/game/share-code.ts';
import { makeQr } from '../src/ui/qr.ts';
import { analyzeGame, tally, winRate } from '../src/ai/analysis.ts';
import { toIndex } from '../src/game/rules.ts';

const P = (x: number, y: number) => toIndex(x, y);

describe('棋谱链接编码', () => {
  const moves = [P(7, 7), P(8, 7), P(7, 8), P(8, 8), P(7, 9), P(8, 9), P(7, 10), P(8, 10), P(7, 11)];

  it('编码后能原样解回来（棋谱、结果、名字、日期）', () => {
    const date = new Date(2026, 11, 18, 21, 30).getTime();
    const code = encodeGame({ moves, result: null, black: '云中客', white: '电脑 · 中级', date });
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    const g = decodeGame(code)!;
    expect(g.moves).toEqual(moves);
    expect(g.result?.winner).toBe(1); // 按棋谱重放算出五连
    expect(g.black).toBe('云中客');
    expect(g.white).toBe('电脑 · 中级');
    const d = new Date(g.date);
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 11, 18]);
  });

  it('认输和没有名字也能表示', () => {
    const short = moves.slice(0, 4);
    const code = encodeGame({ moves: short, result: { winner: 2, reason: 'resign' }, black: null, white: null, date: Date.now() });
    const g = decodeGame(code)!;
    expect(g.result).toEqual({ winner: 2, reason: 'resign' });
    expect(g.black).toBeNull();
  });

  it('60 手的棋，链接编码不到 100 个字符', () => {
    const many: number[] = [];
    for (let i = 0; many.length < 60; i += 7) if (!many.includes(i % 225)) many.push(i % 225);
    expect(encodeGame({ moves: many, result: null, black: null, white: null, date: Date.now() }).length).toBeLessThan(100);
  });

  it('乱写的、截断的、不合法的棋谱都返回 null', () => {
    expect(decodeGame('')).toBeNull();
    expect(decodeGame('!!!')).toBeNull();
    const code = encodeGame({ moves, result: null, black: 'a', white: 'b', date: Date.now() });
    expect(decodeGame(code.slice(0, 8))).toBeNull();
    // 两手下在同一个点
    expect(decodeGame(encodeGame({ moves: [5, 5], result: null, black: null, white: null, date: Date.now() }))).toBeNull();
  });
});

describe('二维码', () => {
  it('尺寸按内容长短选版本，定位图形在三个角', () => {
    const q = makeQr('https://example.com/g/AQIJ7xZwgH9iUmFxY2ByZEVUU29uN0ODMyNzCeS6keS4reWuohDnlLXohJEgwrcg5Lit57qn');
    expect((q.size - 17) % 4).toBe(0);
    expect(q.size).toBeGreaterThanOrEqual(41);
    // 左上角定位图形：外圈深、第二圈浅、中心深
    expect(q.modules[0][0]).toBe(true);
    expect(q.modules[1][1]).toBe(false);
    expect(q.modules[3][3]).toBe(true);
    expect(q.modules[0][q.size - 1]).toBe(true);
    expect(q.modules[q.size - 1][0]).toBe(true);
    expect(makeQr('hi').size).toBe(21);
  });
});

describe('复盘分析', () => {
  it('分数换胜率：算出胜负是 100% / 0%，平局附近是 50%', () => {
    expect(winRate(2_000_000_000)).toBe(1);
    expect(winRate(-2_000_000_000)).toBe(0);
    expect(winRate(0)).toBeCloseTo(0.5);
  });

  it('对方冲四不挡会被标成失误，推荐点是挡的位置', () => {
    // 白先在 G8 挡住一头，黑横着连成 H8 J8 K8 L8（冲四，只剩 M8 能成五）：白不挡，下在别处
    const moves = [P(7, 7), P(6, 7), P(8, 7), P(0, 2), P(9, 7), P(14, 14), P(10, 7), P(0, 0)];
    const a = analyzeGame(moves, undefined, { timeMs: 80, maxDepth: 4 });
    const last = a.notes[7];
    expect(last.tag).toBe('bad');
    expect(last.why).toBe('noBlockFive');
    expect(last.best).toBe(P(11, 7));
    expect(last.black).toBe(1);
  });

  it('错过一步成五被标成"错过必胜"', () => {
    // 黑冲四（G8 被白挡住），白第 8 手没挡；黑第 9 手不成五，下在别处，白随后就能挡住
    const moves = [P(7, 7), P(6, 7), P(8, 7), P(0, 2), P(9, 7), P(0, 4), P(10, 7), P(14, 0), P(3, 12)];
    const a = analyzeGame(moves, undefined, { timeMs: 80, maxDepth: 4 });
    const n = a.notes[8];
    expect(n.tag).toBe('miss');
    expect(n.why).toBe('missFive');
    expect(tally(a, 1).miss).toBe(1);
  });
});
