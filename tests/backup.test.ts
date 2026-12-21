import { describe, expect, it } from 'vitest';
import { makeBackup, parseBackup, restoreBackup } from '../src/store/backup.ts';

function fake(init: Record<string, string> = {}, limit = Infinity) {
  const m = new Map(Object.entries(init));
  return {
    m,
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new Error('quota');
      m.set(k, v);
    },
  };
}
const rec = (id: string, endedAt: number) => ({ id, endedAt });

describe('备份和恢复', () => {
  it('只导出自己的数据，恢复后一样', () => {
    const a = fake({ 'qipan.pid': 'abcdefgh1234', 'qipan.lang': 'zh', other: 'x' });
    const data = parseBackup(makeBackup(a, 1))!;
    expect(data).toEqual({ 'qipan.pid': 'abcdefgh1234', 'qipan.lang': 'zh' });
    const b = fake();
    restoreBackup(b, data);
    expect(b.m.get('qipan.lang')).toBe('zh');
  });

  it('棋谱合并、去重、按时间排', () => {
    const b = fake({ 'qipan.records': JSON.stringify([rec('b', 5), rec('a', 1)]) });
    restoreBackup(b, { 'qipan.records': JSON.stringify([rec('c', 3), rec('a', 1)]) });
    expect(JSON.parse(b.m.get('qipan.records')!).map((r: { id: string }) => r.id)).toEqual(['b', 'c', 'a']);
  });

  it('不认识的文件和不合格的编号不收', () => {
    expect(parseBackup('hello')).toBeNull();
    expect(parseBackup('{"app":"x","v":1,"data":{}}')).toBeNull();
    expect(parseBackup('{"app":"shoutan","v":1,"data":{"evil":"1"}}')).toBeNull();
    expect(parseBackup('{"app":"shoutan","v":1,"data":{"qipan.pid":"<b>","qipan.lang":"en"}}')).toEqual({ 'qipan.lang': 'en' });
  });

  it('存不下时本机原样不动', () => {
    const b = fake({ 'qipan.lang': 'zh' }, 10);
    expect(() => restoreBackup(b, { 'qipan.lang': 'en', 'qipan.x': 'y'.repeat(50) })).toThrow();
    expect(b.m.get('qipan.lang')).toBe('zh');
  });
});
