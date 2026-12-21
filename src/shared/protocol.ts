// 浏览器和对局服务器之间的消息格式（JSON，走 WebSocket）。

import type { GameResult, Rule } from '../game/rules.ts';
import type { GoCfg } from '../go/rules.ts';

export type Seat = 'black' | 'white';
export type Role = Seat | 'spectator';

/** 时限：每方总时间 + 每步加秒（分钟+秒）。null 表示不计时 */
export type TimeControl = '3+2' | '5+5' | '10+10';
export const TIME_CONTROLS: readonly TimeControl[] = ['3+2', '5+5', '10+10'];

export function isTimeControl(v: unknown): v is TimeControl {
  return typeof v === 'string' && (TIME_CONTROLS as readonly string[]).includes(v);
}

/** 时限换成毫秒：[每方总时间, 每步加秒] */
export function tcMs(tc: TimeControl): [number, number] {
  const [m, s] = tc.split('+').map(Number);
  return [m * 60_000, s * 1000];
}

/** 房间设置：时限、规则、是否计等级分、是约朋友还是匹配来的 */
export interface RoomCfg {
  tc: TimeControl | null;
  rule: Rule;
  rated: boolean;
  kind: 'friend' | 'match';
  /** 围棋的房间：路数和目标（目标 0 是完整围棋）；没有就是五子棋 */
  go?: GoCfg | null;
}

/** 快捷短语（不开放打字聊天） */
export const PHRASES = ['hello', 'nice', 'wait', 'oops', 'thanks', 'again'] as const;
export type Phrase = (typeof PHRASES)[number];

/** Swap2 开局的几个阶段：
 *  place3 先手方摆三子（黑白黑）→ choose 后手方选：执黑 / 执白 / 再放两子
 *  → place2 后手方再摆一白一黑 → choose2 先手方选颜色 */
export type OpeningStage = 'place3' | 'choose' | 'place2' | 'choose2';
export type OpeningPick = 'black' | 'white' | 'place2';

export type ClientMsg =
  | { t: 'hello'; pid: string; want?: 'black' | 'white' | 'random'; name?: string; tc?: TimeControl | null; rule?: Rule; go?: GoCfg | null; /** 从快速匹配来的：房间不是匹配房（已经清掉）时不要坐下 */ match?: boolean }
  /** 完整围棋里 idx 为 -1 是停一手 */
  | { t: 'move'; idx: number; n: number }
  /** 完整围棋数子：切换一块棋的死活 */
  | { t: 'mark'; idx: number }
  /** 完整围棋数子：电脑估计的死子（每块一颗就够），只在还没人动过时有用 */
  | { t: 'guess'; dead: number[] }
  /** 同意按现在的死子数；rev 对不上说明对方刚改过，不算 */
  | { t: 'agree'; rev: number }
  /** 谈不拢：接着下 */
  | { t: 'resume' }
  | { t: 'choose'; pick: OpeningPick }
  | { t: 'undo' }
  | { t: 'undo-reply'; ok: boolean }
  | { t: 'draw' }
  | { t: 'draw-reply'; ok: boolean }
  | { t: 'sit'; name?: string }
  | { t: 'resign' }
  | { t: 'rematch' }
  | { t: 'say'; k: Phrase };

/** 完整围棋双方都停了一手以后：一起点死子，两边都同意才数 */
export interface Scoring {
  dead: number[];
  /** 每改一次加一；0 是还没标过 */
  rev: number;
  agreed: Record<Seat, boolean>;
  /** 一方先同意的时间：另一方一直不回应，到时间就照现在的数 */
  since: number | null;
}

export interface RoomView {
  t: 'state';
  you: Role;
  cfg: RoomCfg;
  moves: number[];
  status: 'waiting' | 'playing' | 'ended';
  result: GameResult | null;
  /** 观战的人：有座位空出来了，可以坐下 */
  canSit?: boolean;
  seated: Record<Seat, boolean>;
  online: Record<Seat, boolean>;
  spectators: number;
  /** 现在该谁动（下子或做选择） */
  actor: Seat | null;
  /** Swap2 进行到哪一步（不在开局阶段是 null） */
  opening: OpeningStage | null;
  /** 开局摆子到第几手为止（职业规则 Swap2；自由规则是 0） */
  openEnd: number;
  /** 完整围棋：正在点死子；left 是另一方还有多少毫秒可以改 */
  scoring?: (Omit<Scoring, 'since'> & { left: number | null }) | null;
  /** 完整围棋：数子时确认的死子 */
  dead?: number[] | null;
  /** 谁提出了悔棋 */
  undo: Seat | null;
  /** 谁提出了和棋 */
  draw: Seat | null;
  rematch: Record<Seat, boolean>;
  /** 第几盘（再来一局时加一） */
  game: number;
  /** 双方的昵称（没取名字的是 null） */
  names: Record<Seat, string | null>;
  /** 本房间的比分（各自赢了几盘） */
  score: Record<Seat, number>;
  /** 计时：收到这条消息时双方还剩多少毫秒，running 是正在走的一方 */
  clock: { left: Record<Seat, number>; running: Seat | null } | null;
  /** 掉线的一方还剩多少毫秒就判负 */
  away: Partial<Record<Seat, number>>;
  /** 匹配局：双方的等级分，终局后带上这盘的变化 */
  ratings: Record<Seat, { r: number; n: number; d?: number } | null> | null;
}

export interface SayMsg {
  t: 'say';
  seat: Seat;
  k: Phrase;
}

export type ServerMsg = RoomView | SayMsg | { t: 'error'; code: string };

export const ROOM_ID_RE = /^[a-z0-9]{6,20}$/;
/** 匹配大厅建的房间号固定 12 位，约朋友的是 10 位：只看地址就知道是哪种 */
export const MATCH_ROOM_LEN = 12;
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

// ---------- 快速匹配大厅 ----------

export type LobbyClientMsg = { t: 'seek'; pid: string; tc: TimeControl | null; name?: string };

export type LobbyServerMsg =
  | { t: 'seeking'; r: number; n: number; waiting: number; /** 别的时限有几个人在等 */ others?: { tc: TimeControl | null; n: number }[] }
  | { t: 'matched'; room: string }
  | { t: 'error'; code: string };

/** 定级局数：前这么多盘等级分变化大 */
export const PROVISIONAL_GAMES = 10;
export const START_RATING = 1500;
