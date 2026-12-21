// 一个对局房间 = 一个 Durable Object。
// 用 WebSocket 休眠接口：没人发消息时房间不占用运行时间，免费额度够用。
// 规则全部在 src/shared/room-logic.ts（纯函数，有单元测试）；这里只管连接、存储、定时和等级分上报。

import { DurableObject } from 'cloudflare:workers';
import { BLACK } from '../src/game/rules.ts';
import { PHRASES, PID_RE, PING, PONG, cleanName, type ClientMsg, type RoomCfg, type SayMsg } from '../src/shared/protocol.ts';
import {
  apply,
  initMatch,
  join,
  loadRoom,
  needsRating,
  nextDeadline,
  seatOf,
  setPresence,
  takeSeat,
  tick,
  viewFor,
  type RoomState,
} from '../src/shared/room-logic.ts';
import type { Env } from './index.ts';

interface Attachment {
  pid: string | null;
  /** 上一次发快捷短语的时间（限频） */
  said?: number;
}

/** 三天没有动静的房间自动清掉 */
const IDLE_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_SOCKETS = 64;
const SAY_GAP_MS = 2000;
/** 等级分没报成：隔多久再报、多久以后放弃 */
const RATING_RETRY_MS = 15_000;
const RATING_GIVE_UP_MS = 10 * 60_000;

export interface MatchInit {
  cfg: RoomCfg;
  black: { pid: string; name?: string; r: number; n: number };
  white: { pid: string; name?: string; r: number; n: number };
}

export class Room extends DurableObject<Env> {
  private state: RoomState = loadRoom(null, Date.now());
  private reporting = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    void ctx.blockConcurrencyWhile(async () => {
      this.state = loadRoom(await ctx.storage.get('state'), Date.now());
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // 大厅建房（只有 Worker 内部能调到，外部请求只会转发 WebSocket）
    if (request.method === 'POST' && url.pathname === '/init') {
      if (this.state.seats.black || this.state.seats.white) return new Response('Room in use', { status: 409 });
      const init = (await request.json()) as MatchInit;
      initMatch(this.state, init.cfg, init.black, init.white, Date.now());
      await this.persist();
      return new Response('ok');
    }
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
    const now = Date.now();

    if (msg.t === 'hello') {
      if (typeof msg.pid !== 'string' || !PID_RE.test(msg.pid)) {
        ws.send(JSON.stringify({ t: 'error', code: 'bad-pid' }));
        return;
      }
      ws.serializeAttachment({ pid: msg.pid } satisfies Attachment);
      const changed = join(
        this.state,
        msg.pid,
        { want: msg.want, name: cleanName(msg.name), cfg: { tc: msg.tc, rule: msg.rule, go: msg.go }, match: msg.match === true, online: this.onlinePids() },
        now,
      );
      const presence = setPresence(this.state, this.onlinePids(), now);
      if (changed || presence) await this.persist();
      this.broadcast();
      return;
    }

    const att = ws.deserializeAttachment() as Attachment | null;
    const pid = att?.pid;
    if (!pid) return;

    if (msg.t === 'say') {
      const seat = seatOf(this.state, pid);
      if (!seat || !PHRASES.includes(msg.k) || (att.said && now - att.said < SAY_GAP_MS)) return;
      ws.serializeAttachment({ ...att, said: now } satisfies Attachment);
      const out: SayMsg = { t: 'say', seat, k: msg.k };
      for (const w of this.ctx.getWebSockets()) {
        try {
          w.send(JSON.stringify(out));
        } catch {
          // 已断开
        }
      }
      return;
    }

    if (msg.t === 'sit') {
      if (takeSeat(this.state, pid, this.onlinePids(), now)) {
        const name = cleanName(msg.name);
        if (name) this.state.names[pid] = name;
        setPresence(this.state, this.onlinePids(), now);
        await this.persist();
        this.broadcast();
      } else this.sendState(ws, pid);
      return;
    }

    if (apply(this.state, pid, msg, now)) {
      await this.persist();
      this.broadcast();
      await this.reportRating();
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
    await this.lostSocket(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.lostSocket(ws);
  }

  private async lostSocket(ws: WebSocket): Promise<void> {
    if (setPresence(this.state, this.onlinePids(ws), Date.now())) await this.persist();
    this.broadcast(ws);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    if (tick(this.state, now)) {
      await this.persist();
      this.broadcast();
      await this.reportRating();
      return;
    }
    if (needsRating(this.state)) {
      // 上次没报成
      if (now - this.state.updatedAt < RATING_GIVE_UP_MS) await this.reportRating();
      else {
        this.state.reported = this.state.game;
        await this.persist();
      }
      return;
    }
    const idle = now - this.state.updatedAt;
    if (idle >= IDLE_MS - 60_000 && this.ctx.getWebSockets().length === 0) {
      await this.ctx.storage.deleteAll();
      this.state = loadRoom(null, now);
    } else {
      await this.scheduleAlarm();
    }
  }

  /** 匹配局终局：把结果报给大厅算等级分，再把新等级分告诉双方。没报成就过一会儿再报（大厅按盘去重） */
  private async reportRating(): Promise<void> {
    const s = this.state;
    if (this.reporting || !needsRating(s) || !s.result || !s.seats.black || !s.seats.white) return;
    this.reporting = true;
    const { game } = s;
    const { black, white } = s.seats;
    const score = s.result.winner === 0 ? 0.5 : s.result.winner === BLACK ? 1 : 0;
    try {
      const stub = this.env.LOBBY.get(this.env.LOBBY.idFromName('lobby'));
      const res = await stub.fetch('https://lobby/result', {
        method: 'POST',
        body: JSON.stringify({ a: black, b: white, score, key: `${this.ctx.id.toString()}:${game}` }),
      });
      if (!res.ok) throw new Error(`lobby ${res.status}`);
      const out = (await res.json()) as { a: { r: number; n: number }; b: { r: number; n: number } };
      const put = (pid: string, v: { r: number; n: number }) => (s.ratings[pid] = { r: v.r, n: v.n, d: v.r - (s.ratings[pid]?.r ?? v.r) });
      put(black, out.a);
      put(white, out.b);
      s.reported = game;
      await this.persist();
      this.broadcast();
    } catch {
      // 大厅暂时不可用：定时再报
      await this.scheduleAlarm();
    } finally {
      this.reporting = false;
    }
  }

  private async scheduleAlarm(): Promise<void> {
    const deadline = needsRating(this.state) ? Date.now() + RATING_RETRY_MS : nextDeadline(this.state);
    const idle = this.state.updatedAt + IDLE_MS;
    await this.ctx.storage.setAlarm(deadline !== null ? Math.min(deadline + 50, idle) : idle);
  }

  private async persist(): Promise<void> {
    this.state.updatedAt = Date.now();
    await this.ctx.storage.put('state', this.state);
    await this.scheduleAlarm();
  }

  private sockets(exclude?: WebSocket): { sockets: WebSocket[]; pids: (string | null)[] } {
    const sockets = this.ctx.getWebSockets().filter((w) => w !== exclude);
    const pids = sockets.map((w) => (w.deserializeAttachment() as Attachment | null)?.pid ?? null);
    return { sockets, pids };
  }

  private onlinePids(exclude?: WebSocket): Set<string> {
    return new Set(this.sockets(exclude).pids.filter((p): p is string => !!p));
  }

  private spectatorCount(pids: (string | null)[]): number {
    return new Set(pids.filter((p) => p && !seatOf(this.state, p))).size;
  }

  private sendState(ws: WebSocket, pid: string): void {
    const { pids } = this.sockets();
    const online = new Set(pids.filter((p): p is string => !!p));
    try {
      ws.send(JSON.stringify(viewFor(this.state, pid, online, this.spectatorCount(pids), Date.now())));
    } catch {
      // 连接已断
    }
  }

  private broadcast(exclude?: WebSocket): void {
    const { sockets, pids } = this.sockets(exclude);
    const online = new Set(pids.filter((p): p is string => !!p));
    const spectators = this.spectatorCount(pids);
    const now = Date.now();
    sockets.forEach((w, i) => {
      const pid = pids[i];
      if (!pid) return;
      try {
        w.send(JSON.stringify(viewFor(this.state, pid, online, spectators, now)));
      } catch {
        // 这个连接已经断了，下次广播时就不在列表里了
      }
    });
  }
}
