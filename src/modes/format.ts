// 时间、日期的显示格式。

import { getLang, t } from '../i18n.ts';

/** 3:12、1:02:05 */
export function durationText(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** 今天 14:02 / 昨天 21:15 / 12 月 15 日 */
export function whenText(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (diff === 0) return `${t('today')} ${hm}`;
  if (diff === 1) return `${t('yesterday')} ${hm}`;
  if (getLang() === 'zh') return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return d.toLocaleDateString('en', { month: 'short', day: 'numeric' });
}
