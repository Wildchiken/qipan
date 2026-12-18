// 棋谱链接：整盘棋直接装进地址里（/g/<编码>），服务器不用存任何东西，链接永远有效。
//
// 编码是一串字节再转成 base64url：
//   [版本 1][结果][日期 2 字节][手数][每手 1 字节 …][黑方名字长度][名字 UTF-8][白方名字长度][名字]
// 结果：低 2 位是胜方（0 未结束、1 黑、2 白、3 和棋），第 3 位表示认输。
// 日期是 2020-01-01 起的天数。一盘 60 手的棋大约 90 个字符。

import { NAME_MAX, cleanName } from '../shared/protocol.ts';
import { replay, type Color, type GameResult } from './rules.ts';

export interface SharedGame {
  moves: number[];
  result: GameResult | null;
  black: string | null;
  white: string | null;
  /** 对局结束的日期（毫秒时间戳；链接里只存到天，解出来是那天中午） */
  date: number;
}

const VERSION = 1;
const EPOCH = Date.UTC(2020, 0, 1);
const DAY = 86_400_000;

function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

function nameBytes(name: string | null): Uint8Array {
  const clean = cleanName(name ?? '') ?? '';
  return new TextEncoder().encode(clean).slice(0, NAME_MAX * 4);
}

export function encodeGame(g: SharedGame): string {
  const b = nameBytes(g.black);
  const w = nameBytes(g.white);
  const out = new Uint8Array(5 + g.moves.length + 2 + b.length + w.length);
  const r = g.result;
  const winner = !r ? 0 : r.winner === 0 ? 3 : r.winner;
  out[0] = VERSION;
  out[1] = winner | (r?.reason === 'resign' ? 4 : 0);
  // 按本地日期记天数（不带时刻），解码时还原成那天中午，避免时区让日期差一天
  const d = new Date(g.date);
  const day = Math.max(0, Math.min(65535, Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / DAY)));
  out[2] = day >> 8;
  out[3] = day & 255;
  out[4] = g.moves.length;
  out.set(g.moves, 5);
  let k = 5 + g.moves.length;
  out[k++] = b.length;
  out.set(b, k);
  k += b.length;
  out[k++] = w.length;
  out.set(w, k);
  return toB64url(out);
}

/** 解不开或棋谱不合法返回 null */
export function decodeGame(code: string): SharedGame | null {
  const bytes = fromB64url(code);
  if (!bytes || bytes.length < 7 || bytes[0] !== VERSION) return null;
  const n = bytes[4];
  if (bytes.length < 5 + n + 2) return null;
  const moves = [...bytes.slice(5, 5 + n)];
  let k = 5 + n;
  const dec = new TextDecoder('utf-8', { fatal: false });
  const readName = (): string | null | undefined => {
    if (k >= bytes.length) return undefined;
    const len = bytes[k++];
    if (k + len > bytes.length) return undefined;
    const s = dec.decode(bytes.slice(k, k + len));
    k += len;
    return cleanName(s);
  };
  const black = readName();
  const white = readName();
  if (black === undefined || white === undefined) return null;

  let played: GameResult | null;
  try {
    played = replay(moves).result;
  } catch {
    return null;
  }
  const flag = bytes[1];
  const w = flag & 3;
  let result: GameResult | null = played;
  if (!played) {
    if (flag & 4 && (w === 1 || w === 2)) result = { winner: w as Color, reason: 'resign' };
    else if (w === 3) result = { winner: 0, reason: 'draw' };
    else result = null;
  }
  const u = new Date(EPOCH + ((bytes[2] << 8) | bytes[3]) * DAY);
  const date = new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), 12).getTime();
  return { moves, result, black, white, date };
}

