import { describe, expect, it } from 'vitest';
import { cleanName } from '../src/shared/protocol.ts';
import { outcome, type GameRecord } from '../src/store/records.ts';
import { durationText } from '../src/modes/format.ts';

const rec = (winner: 0 | 1 | 2, me?: 1 | 2): GameRecord => ({
  id: 'x',
  mode: me ? 'ai' : 'local',
  moves: [112],
  result: { winner, reason: winner ? 'five' : 'draw' },
  me,
  startedAt: 0,
  endedAt: 1,
});

describe('昵称', () => {
  it('去掉首尾空白和控制字符，合并空格', () => {
    expect(cleanName('  云中\u0000客  ')).toBe('云中客');
    expect(cleanName('a   b')).toBe('a b');
  });
  it('最多 12 个字（按字符算，表情不会被切半）', () => {
    expect(cleanName('一二三四五六七八九十甲乙丙丁')).toBe('一二三四五六七八九十甲乙');
    expect([...(cleanName('😀'.repeat(20)) ?? '')].length).toBe(12);
  });
  it('空的或不是字符串返回 null', () => {
    expect(cleanName('   ')).toBeNull();
    expect(cleanName(42)).toBeNull();
    expect(cleanName(undefined)).toBeNull();
  });
});

describe('对局记录的结果', () => {
  it('有本人时按胜负算', () => {
    expect(outcome(rec(1, 1))).toBe('win');
    expect(outcome(rec(2, 1))).toBe('loss');
    expect(outcome(rec(0, 2))).toBe('draw');
  });
  it('同屏没有本人，按黑白算', () => {
    expect(outcome(rec(1))).toBe('black');
    expect(outcome(rec(2))).toBe('white');
  });
});

describe('用时显示', () => {
  it('分:秒，超过一小时带小时', () => {
    expect(durationText(192_000)).toBe('3:12');
    expect(durationText(5_000)).toBe('0:05');
    expect(durationText(3_725_000)).toBe('1:02:05');
  });
});
