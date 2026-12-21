import { describe, expect, it } from 'vitest';
import { captureTurning, levelStat, turningFromNotes, NO_POINT } from '../src/modes/turning.ts';
import { chooseGoMove } from '../src/go/ai.ts';
import { captureResult, isLegal, newGo, playGo } from '../src/go/rules.ts';
import type { GameRecord } from '../src/store/records.ts';

const at = (x: number, y: number) => y * 9 + x;

describe('转折点：逐手胜率', () => {
  const note = (n: number, before: number, after: number) => ({ n, best: 100 + n, before, after });
  it('取最后一次由能下变成落后的那一手，只看本人', () => {
    const notes = [note(0, 0.5, 0.5), note(1, 0.5, 0.1), note(2, 0.9, 0.3), note(3, 0.7, 0.2), note(4, 0.8, 0.2), note(5, 0.8, 0.8), note(6, 0.2, 0.02)];
    expect(turningFromNotes(notes, 1)?.n).toBe(4);
    expect(turningFromNotes(notes, 2)?.n).toBe(3);
  });
  it('没有翻转就取掉得最多的；都不明显就没有', () => {
    expect(turningFromNotes([note(0, 0.35, 0.2), note(2, 0.3, 0.05)], 1)?.n).toBe(2);
    expect(turningFromNotes([note(0, 0.5, 0.45), note(2, 0.45, 0.4)], 1)).toBeNull();
  });
});

describe('转折点：吃子围棋', () => {
  it('被叫吃没去救：指出那一手和救的点', () => {
    // 黑 4,4 被白从三面围，轮到黑时只剩 4,5 一口气，黑脱先，被提
    const m = [at(4, 4), at(3, 4), at(0, 0), at(5, 4), at(0, 8), at(4, 3), at(8, 8), at(4, 5)];
    const x = captureTurning(m, 9, 1)!;
    expect(x).toMatchObject({ n: 6, kind: 'unsaved', stones: 1, best: at(4, 5) });
  });
  it('自己走进只剩一口气的地方', () => {
    // 白先占好 1,0 旁边，黑下在角上一口气，被提
    const m = [at(8, 8), at(1, 0), at(0, 0), at(0, 1)];
    expect(captureTurning(m, 9, 1)).toMatchObject({ n: 2, kind: 'selfAtari', stones: 1, best: NO_POINT });
  });
  it('没被吃过就没有', () => {
    expect(captureTurning([at(4, 4), at(3, 3)], 9, 1)).toBeNull();
  });
  it('随便下 60 盘：给出的一定是本人的手，推荐点都能下', () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let found = 0;
    for (let g = 0; g < 60; g++) {
      const s = newGo(9);
      const moves: number[] = [];
      while (moves.length < 200 && !captureResult(s, 5)) {
        const mv = chooseGoMove(s, 5, 1, rng);
        if (mv < 0) break;
        playGo(s, mv);
        moves.push(mv);
      }
      for (const me of [1, 2] as const) {
        const x = captureTurning(moves, 9, me);
        if (!x) {
          expect(s.captures[me === 1 ? 2 : 1]).toBe(0);
          continue;
        }
        found++;
        expect(x.n % 2).toBe(me === 1 ? 0 : 1);
        if (x.best >= 0) {
          const u = newGo(9);
          for (const mv of moves.slice(0, x.n)) playGo(u, mv);
          expect(isLegal(u, x.best)).toBe(true);
          expect(x.best).not.toBe(moves[x.n]);
        }
      }
    }
    expect(found).toBeGreaterThan(50);
  });
});

describe('分档战绩', () => {
  const rec = (over: Partial<GameRecord>, win: boolean): GameRecord => ({ id: 'x', mode: 'ai', moves: [], me: 1, level: 1, result: { winner: win ? 1 : 2, reason: 'resign' }, startedAt: 0, endedAt: 0, ...over }) as GameRecord;
  it('按棋种和档分开，重下的不算，连胜从最近一盘数起', () => {
    const go = { game: 'go' as const, go: { size: 9 as const, target: 0 as const } };
    const list = [rec({}, true), rec({ retry: true }, false), rec({}, true), rec({}, false), rec({}, true), rec({ level: 2 }, false), rec(go, false), rec({ mode: 'online' }, false)];
    expect(levelStat(list, 'gomoku', 1)).toEqual({ w: 3, l: 1, d: 0, streak: 2 });
    expect(levelStat(list, 'gomoku', 2)).toEqual({ w: 0, l: 1, d: 0, streak: -1 });
    expect(levelStat(list, 'full', 1)).toEqual({ w: 0, l: 1, d: 0, streak: -1 });
    expect(levelStat(list, 'capture', 1).l).toBe(0);
  });
});
