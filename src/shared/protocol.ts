// 浏览器和对局服务器之间的消息格式（JSON，走 WebSocket）。

import type { GameResult } from '../game/rules.ts';

export type Seat = 'black' | 'white';
export type Role = Seat | 'spectator';

export type ClientMsg =
  | { t: 'hello'; pid: string; want?: 'black' | 'white' | 'random'; name?: string }
  | { t: 'move'; idx: number; n: number }
  | { t: 'undo' }
  | { t: 'undo-reply'; ok: boolean }
  | { t: 'resign' }
  | { t: 'rematch' };

export interface RoomView {
  t: 'state';
  you: Role;
  moves: number[];
  status: 'waiting' | 'playing' | 'ended';
  result: GameResult | null;
  seated: Record<Seat, boolean>;
  online: Record<Seat, boolean>;
  spectators: number;
  /** 谁提出了悔棋 */
  undo: Seat | null;
  rematch: Record<Seat, boolean>;
  /** 第几盘（再来一局时加一） */
  game: number;
  /** 双方的昵称（没取名字的是 null） */
  names: Record<Seat, string | null>;
}

export type ServerMsg = RoomView | { t: 'error'; code: string };

export const ROOM_ID_RE = /^[a-z0-9]{6,20}$/;
export const PID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const NAME_MAX = 12;

/** 昵称：去掉控制字符和首尾空白，最多 12 个字；不合格返回 null */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = [...raw.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e]/g, '').trim().replace(/\s+/g, ' ')]
    .slice(0, NAME_MAX)
    .join('');
  return s || null;
}

/** 心跳：服务器自动回复，不需要唤醒对局进程 */
export const PING = 'ping';
export const PONG = 'pong';
