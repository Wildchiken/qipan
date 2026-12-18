// 一个对局房间 = 一个 Durable Object。
// 用 WebSocket 休眠接口：没人发消息时房间不占用运行时间，免费额度够用。
// 所有落子都在这里按同一份规则校验，浏览器只是显示。

import { DurableObject } from 'cloudflare:workers';
import { BLACK, WHITE, canPlay, colorOfMove, replay, type Color, type GameResult } from '../src/game/rules.ts';
import { PID_RE, PING, PONG, cleanName, type ClientMsg, type RoomView, type Seat } from '../src/shared/protocol.ts';
import type { Env } from './index.ts';

interface RoomState {
  v: 1;
  seats: Record<Seat, string | null>;
  moves: number[];
  status: 'waiting' | 'playing' | 'ended';
  result: GameResult | null;
  undo: Seat | null;
  rematch: Record<Seat, boolean>;
  game: number;
  updatedAt: number;
  /** 玩家编号 → 昵称（旧房间没有这一项） */
  names?: Record<string, string>;
}

interface Attachment {
  pid: string | null;
}

/** 三天没有动静的房间自动清掉 */
const IDLE_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_SOCKETS = 64;

const fresh = (): RoomState => ({
  v: 1,
  seats: { black: null, white: null },
  moves: [],
  status: 'waiting',
  result: null,
  undo: null,
  rematch: { black: false, white: false },
  game: 1,
  updatedAt: Date.now(),
});

const seatColor = (seat: Seat): Color => (seat === 'black' ? BLACK : WHITE);
const otherSeat = (seat: Seat): Seat => (seat === 'black' ? 'white' : 'black');

export class Room extends DurableObject<Env> {
  private state: RoomState = fresh();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    void ctx.blockConcurrencyWhile(async () => {
      this.state = (await ctx.storage.get<RoomState>('state')) ?? fresh();
    });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) {
      return new Response('Room is full', { status: 429 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid: null } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > 512) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw) as ClientMsg;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'hello') {
      await this.hello(ws, msg);
      return;
    }
    const pid = (ws.deserializeAttachment() as Attachment | null)?.pid;
    if (!pid) return;
    const seat = this.seatOf(pid);
    if (!seat) return; // 观战者只能看
    if (this.apply(seat, msg)) {
      await this.persist();
      this.broadcast();
    } else {
      this.sendState(ws, pid);
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // 已经关了
    }
    this.broadcast(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    this.broadcast(ws);
  }

  async alarm(): Promise<void> {
    const idle = Date.now() - this.state.updatedAt;
    if (idle >= IDLE_MS - 60_000 && this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.deleteAll();
      this.state = fresh();
    } else {
      await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
    }
  }

  private seatOf(pid: string): Seat | null {
    if (this.state.seats.black === pid) return 'black';
    if (this.state.seats.white === pid) return 'white';
    return null;
  }

  private async hello(ws: WebSocket, msg: Extract<ClientMsg, { t: 'hello' }>): Promise<void> {
    if (typeof msg.pid !== 'string' || !PID_RE.test(msg.pid)) {
      ws.send(JSON.stringify({ t: 'error', code: 'bad-pid' }));
      return;
    }
    ws.serializeAttachment({ pid: msg.pid } satisfies Attachment);
    const s = this.state;
    let changed = false;
    const name = cleanName(msg.name);
    if (!this.seatOf(msg.pid)) {
      if (!s.seats.black && !s.seats.white) {
        // 第一个进来的人（创建链接的人）可以选颜色
        const want: Seat =
          msg.want === 'black' || msg.want === 'white' ? msg.want : Math.random() < 0.5 ? 'black' : 'white';
        s.seats[want] = msg.pid;
        changed = true;
      } else if (!s.seats.black || !s.seats.white) {
        s.seats[s.seats.black ? 'white' : 'black'] = msg.pid;
        if (s.status === 'waiting') s.status = 'playing';
        changed = true;
      }
    }
    if (name && this.seatOf(msg.pid) && s.names?.[msg.pid] !== name) {
      s.names = { ...(s.names ?? {}), [msg.pid]: name };
      changed = true;
    }
    if (changed) await this.persist();
    this.broadcast();
  }

  /** 按规则处理一条操作，返回状态有没有变 */
  private apply(seat: Seat, msg: ClientMsg): boolean {
    const s = this.state;
    switch (msg.t) {
      case 'move': {
        if (s.status !== 'playing') return false;
        if (colorOfMove(s.moves.length) !== seatColor(seat)) return false;
        if (msg.n !== s.moves.length) return false;
        if (!canPlay(replay(s.moves).board, msg.idx)) return false;
        s.moves.push(msg.idx);
        s.undo = null;
        const result = replay(s.moves).result;
        if (result) this.end(result);
        return true;
      }
      case 'undo': {
        if (s.status !== 'playing' || s.undo) return false;
        const mine = seatColor(seat);
        if (!s.moves.some((_, i) => colorOfMove(i) === mine)) return false;
        s.undo = seat;
        return true;
      }
      case 'undo-reply': {
        if (!s.undo || s.undo === seat || s.status !== 'playing') return false;
        if (msg.ok) {
          // 退到提出悔棋的人自己的上一手之前
          const requester = seatColor(s.undo);
          while (s.moves.length) {
            const c = colorOfMove(s.moves.length - 1);
            s.moves.pop();
            if (c === requester) break;
          }
        }
        s.undo = null;
        return true;
      }
      case 'resign': {
        if (s.status !== 'playing') return false;
        this.end({ winner: seatColor(otherSeat(seat)), reason: 'resign' });
        return true;
      }
      case 'rematch': {
        if (s.status !== 'ended' || s.rematch[seat]) return false;
        s.rematch[seat] = true;
        if (s.rematch.black && s.rematch.white) {
          // 交换先后手再来一局
          s.seats = { black: s.seats.white, white: s.seats.black };
          s.moves = [];
          s.result = null;
          s.status = 'playing';
          s.undo = null;
          s.rematch = { black: false, white: false };
          s.game += 1;
        }
        return true;
      }
      default:
        return false;
    }
  }

  private end(result: GameResult): void {
    const s = this.state;
    s.result = result;
    s.status = 'ended';
    s.undo = null;
    s.rematch = { black: false, white: false };
  }

  private async persist(): Promise<void> {
    this.state.updatedAt = Date.now();
    await this.ctx.storage.put('state', this.state);
    await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }

  private presence(exclude?: WebSocket) {
    const sockets = this.ctx.getWebSockets().filter((w) => w !== exclude);
    const pids = sockets.map((w) => (w.deserializeAttachment() as Attachment | null)?.pid ?? null);
    const s = this.state;
    const online = {
      black: !!s.seats.black && pids.includes(s.seats.black),
      white: !!s.seats.white && pids.includes(s.seats.white),
    };
    const spectators = new Set(pids.filter((p) => p && !this.seatOf(p))).size;
    return { sockets, pids, online, spectators };
  }

  private viewFor(pid: string, online: Record<Seat, boolean>, spectators: number): RoomView {
    const s = this.state;
    return {
      t: 'state',
      you: this.seatOf(pid) ?? 'spectator',
      moves: s.moves,
      status: s.status,
      result: s.result,
      seated: { black: !!s.seats.black, white: !!s.seats.white },
      online,
      spectators,
      undo: s.undo,
      rematch: s.rematch,
      game: s.game,
      names: {
        black: (s.seats.black && s.names?.[s.seats.black]) || null,
        white: (s.seats.white && s.names?.[s.seats.white]) || null,
      },
    };
  }

  private sendState(ws: WebSocket, pid: string): void {
    const { online, spectators } = this.presence();
    try {
      ws.send(JSON.stringify(this.viewFor(pid, online, spectators)));
    } catch {
      // 连接已断
    }
  }

  private broadcast(exclude?: WebSocket): void {
    const { sockets, pids, online, spectators } = this.presence(exclude);
    sockets.forEach((w, i) => {
      const pid = pids[i];
      if (!pid) return;
      try {
        w.send(JSON.stringify(this.viewFor(pid, online, spectators)));
      } catch {
        // 这个连接已经断了，下次广播时就不在列表里了
      }
    });
  }
}
