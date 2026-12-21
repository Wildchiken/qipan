// 备份和恢复：把这台设备上的名字、设置、棋谱、做题进度存成一个文件，换手机或清浏览器之前用。
// 只在本机读写文件，不上传。

import { PID_RE } from '../shared/protocol.ts';

const PREFIX = 'qipan.';
const RECORDS = 'qipan.records';
const PID = 'qipan.pid';
const MAX_RECORDS = 300;

interface Backup {
  app: 'shoutan';
  v: 1;
  at: number;
  data: Record<string, string>;
}

type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem'>;

export function makeBackup(s: Store, at: number): string {
  const data: Record<string, string> = {};
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    const v = k?.startsWith(PREFIX) ? s.getItem(k) : null;
    if (k && v !== null) data[k] = v;
  }
  return JSON.stringify({ app: 'shoutan', v: 1, at, data } satisfies Backup);
}

/** 读备份文件；不是我们的文件就返回 null */
export function parseBackup(text: string): Record<string, string> | null {
  try {
    const b = JSON.parse(text) as Partial<Backup> | null;
    if (b?.app !== 'shoutan' || b.v !== 1 || !b.data || typeof b.data !== 'object') return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.data)) if (k.startsWith(PREFIX) && typeof v === 'string') out[k] = v;
    if (out[PID] !== undefined && !PID_RE.test(out[PID])) delete out[PID];
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}

function records(raw: string | null | undefined): { id: string; endedAt: number }[] {
  try {
    const list = JSON.parse(raw ?? '[]') as { id: string; endedAt: number }[];
    return Array.isArray(list) ? list.filter((r) => r && typeof r.id === 'string') : [];
  } catch {
    return [];
  }
}

/** 恢复：棋谱和本机的合在一起（同一盘只留一份），其余以备份为准。存不下时抛错，本机原样不动 */
export function restoreBackup(s: Store, data: Record<string, string>): void {
  const mine = records(s.getItem(RECORDS));
  const seen = new Set(mine.map((r) => r.id));
  const merged = [...mine, ...records(data[RECORDS]).filter((r) => !seen.has(r.id))].sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0)).slice(0, MAX_RECORDS);
  const next: Record<string, string> = { ...data, [RECORDS]: JSON.stringify(merged) };
  const before = Object.keys(next).map((k) => [k, s.getItem(k)] as const);
  try {
    for (const [k, v] of Object.entries(next)) s.setItem(k, v);
  } catch (e) {
    for (const [k, v] of before) if (v !== null) s.setItem(k, v);
    throw e;
  }
}
