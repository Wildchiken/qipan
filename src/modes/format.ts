// 时间、日期的显示格式。

import { getLang, t } from '../i18n.ts';
import type { GameResult } from '../game/rules.ts';

/** 怎么结束的：五子连珠、认输、超时…… */
export function endHowText(r: GameResult | null, target?: number): string {
  if (!r) return '';
  switch (r.reason) {
    case 'capture':
      return t('goByCapture', { n: target ?? 0 });
    case 'noMoves':
      return t('goNoMoves');
    case 'score': {
      const m = Math.abs(r.margin ?? 0);
      return t('goByScore', { n: Number.isInteger(m) ? m : m.toFixed(1) });
    }
    case 'five':
      return t('byFive');
    case 'resign':
      return t('resigned');
    case 'timeout':
      return t('endTimeout');
    case 'abandon':
      return t('endAbandon');
    case 'agreed':
      return t('byAgreement');
    case 'aborted':
      return t('aborted');
    default:
      return t('boardFull');
  }
}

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

/** 只有日期：今天 / 昨天 / 12 月 15 日 / 2025 年 12 月 15 日 */
export function dateText(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const n = new Date(now);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(n) - day(d)) / 86_400_000);
  if (diff === 0) return t('today');
  if (diff === 1) return t('yesterday');
  const sameYear = d.getFullYear() === n.getFullYear();
  if (getLang() === 'zh') return `${sameYear ? '' : `${d.getFullYear()} 年 `}${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  return d.toLocaleDateString('en', sameYear ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' });
}
