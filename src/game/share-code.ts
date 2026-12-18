// 棋谱链接：整盘棋直接装进地址里（/g/<编码>），服务器不用存任何东西，链接永远有效。
//
// 编码是一串字节再转成 base64url：
//   [版本 1][结果][日期 2 字节][手数][每手 1 字节 …][黑方名字长度][名字 UTF-8][白方名字长度][名字]
// 结果字节：
//   低 2 位是胜方（0 未结束、1 黑、2 白、3 和棋），第 3 位表示认输（老链接只有这些）；
//   第 4 位：职业规则；第 5 位：Swap2 加摆了两子（开局到第 5 手，否则到第 3 手）；
//   第 6、7 位：别的结束方式（1 超时、2 断线、3 协议和棋）。
// 日期是 2020-01-01 起的天数。一盘 60 手的棋大约 90 个字符。
//
// 吃子围棋用版本 2：日期后面多两个字节（路数、先吃几子），其余相同。胜负按棋谱重算，
// 吃够了子就是 capture；没吃够才看结果字节里的认输、超时等。

import { NAME_MAX, cleanName } from '../shared/protocol.ts';
import { replay, type Color, type EndReason, type GameResult, type Rule } from './rules.ts';
import { captureResult, isGoSize, isGoTarget, replayGo, type GoCfg } from '../go/rules.ts';

export interface SharedGame {
  moves: number[];
  result: GameResult | null;
  black: string | null;
  white: string | null;
  /** 对局结束的日期（毫秒时间戳；链接里只存到天，解出来是那天中午） */
  date: number;
  /** 规则（没有就是自由规则） */
  rule?: Rule;
  /** 职业规则的开局摆子到第几手为止 */
  openEnd?: number;
  /** 吃子围棋：路数和目标 */
  go?: GoCfg;
}

const VERSION = 1;
const VERSION_GO = 2;
const RENJU = 8;
const PLACE2 = 16;
const OTHER_ENDS: EndReason[] = ['timeout', 'abandon', 'agreed'];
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
  const go = g.go ? 2 : 0;
  const out = new Uint8Array(5 + go + g.moves.length + 2 + b.length + w.length);
  const r = g.result;
  const winner = !r ? 0 : r.winner === 0 ? 3 : r.winner;
  out[0] = g.go ? VERSION_GO : VERSION;
  const renju = !g.go && g.rule === 'renju';
  const other = r ? OTHER_ENDS.indexOf(r.reason) + 1 : 0;
  out[1] = winner | (r?.reason === 'resign' ? 4 : 0) | (renju ? RENJU : 0) | (renju && (g.openEnd ?? 0) >= 5 ? PLACE2 : 0) | (other << 5);
  // 按本地日期记天数（不带时刻），解码时还原成那天中午，避免时区让日期差一天
  const d = new Date(g.date);
  const day = Math.max(0, Math.min(65535, Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / DAY)));
  out[2] = day >> 8;
  out[3] = day & 255;
  if (g.go) {
    out[4] = g.go.size;
    out[5] = g.go.target;
  }
  out[4 + go] = g.moves.length;
  out.set(g.moves, 5 + go);
  let k = 5 + go + g.moves.length;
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
  if (!bytes || bytes.length < 7 || (bytes[0] !== VERSION && bytes[0] !== VERSION_GO)) return null;
  let go: GoCfg | undefined;
  let k = 4;
  if (bytes[0] === VERSION_GO) {
    const size = bytes[4];
    const target = bytes[5];
    if (!isGoSize(size) || !isGoTarget(target)) return null;
    go = { size, target };
    k = 6;
  }
  const n = bytes[k++];
  if (bytes.length < k + n + 2) return null;
  const moves = [...bytes.slice(k, k + n)];
  k += n;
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

  const flag = bytes[1];
  const rule: Rule = !go && flag & RENJU ? 'renju' : 'free';
  let played: GameResult | null;
  try {
    if (go) {
      const st = replayGo(moves, go.size);
      played = captureResult(st, go.target);
    } else played = replay(moves, undefined, rule).result;
  } catch {
    return null;
  }
  const w = flag & 3;
  const other = OTHER_ENDS[(flag >> 5) - 1];
  let result: GameResult | null = played;
  if (!played) {
    if (flag & 4 && (w === 1 || w === 2)) result = { winner: w as Color, reason: 'resign' };
    else if (other && (w === 1 || w === 2) && other !== 'agreed') result = { winner: w as Color, reason: other };
    else if (w === 3) result = { winner: 0, reason: other === 'agreed' ? 'agreed' : 'draw' };
    else result = null;
  }
  const u = new Date(EPOCH + ((bytes[2] << 8) | bytes[3]) * DAY);
  const date = new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), 12).getTime();
  const out: SharedGame = { moves, result, black, white, date };
  if (go) out.go = go;
  if (rule === 'renju') {
    out.rule = rule;
    out.openEnd = Math.min(moves.length, flag & PLACE2 ? 5 : 3);
  }
  return out;
}

