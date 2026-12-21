// 快速匹配大厅 + 匿名等级分，全站只有一个（idFromName('lobby')）。
// 等待中的人只存在各自 WebSocket 的附件里（休眠后也还在），不写存储；
// 等级分按玩家编号（每台设备随机生成，不登录）存在这个 Durable Object 的存储里。

import { DurableObject } from 'cloudflare:workers';
import {
  PID_RE,
  PING,
  PONG,
  MATCH_ROOM_LEN,
  cleanName,
  isTimeControl,
  type LobbyClientMsg,
  type LobbyServerMsg,
  type RoomCfg,
  type TimeControl,
} from '../src/shared/protocol.ts';
import { newRating, pickPairs, rate, type Rating, type Seeker } from '../src/shared/rating.ts';
import type { MatchInit } from './room.ts';
import type { Env } from './index.ts';

interface Attachment {
  id: number;
  seek: (Omit<Seeker, 'id'> & { name?: string }) | null;
}

/** 有人在等时，每隔多久重新配一次（放宽等级分范围） */
const TICK_MS = 2000;
const MAX_SOCKETS = 2000;
const ROOM_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function roomId(): string {
  const bytes = new Uint8Array(MATCH_ROOM_LEN);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join('');
}

export class Lobby extends DurableObject<Env> {
  private nextId = 1;
  /** 正在配对（等房间建好时会让出执行权，不能同时配两遍） */
  private matching: Promise<void> | null = null;
  private again = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
    for (const w of this.ctx.getWebSockets()) {
      const id = (w.deserializeAttachment() as Attachment | null)?.id ?? 0;
      this.nextId = Math.max(this.nextId, id + 1);
    }
  }

  private async rating(pid: string): Promise<Rating & { /** 最近算过分的那一盘 */ last?: string }> {
    return (await this.ctx.storage.get<Rating & { last?: string }>(`r:${pid}`)) ?? newRating();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/result') {
      // 房间报结果（只有 Worker 内部能调到）
      const { a, b, score, key } = (await request.json()) as { a: string; b: string; score: 1 | 0.5 | 0; key: string };
      if (!PID_RE.test(a) || !PID_RE.test(b) || a === b || ![0, 0.5, 1].includes(score)) {
        return new Response('Bad result', { status: 400 });
      }
      const [oa, ob] = [await this.rating(a), await this.rating(b)];
      // 房间没收到回信会再报一次：同一盘只算一回
      if (oa.last === key && ob.last === key) return Response.json({ a: oa, b: ob });
      const [ra, rb] = rate(oa, ob, score).map((x) => ({ ...x, last: key }));
      await this.ctx.storage.put({ [`r:${a}`]: ra, [`r:${b}`]: rb });
      return Response.json({ a: ra, b: rb });
    }
    if (request.method === 'POST' && url.pathname === '/rating') {
      const { pid } = (await request.json()) as { pid: string };
      if (typeof pid !== 'string' || !PID_RE.test(pid)) return new Response('Bad pid', { status: 400 });
      const { r, n } = await this.rating(pid);
      return Response.json({ r, n });
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) {
      return new Response('Lobby is full', { status: 429 });
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ id: this.nextId++, seek: null } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string' || raw.length > 512) return;
    let msg: LobbyClientMsg;
    try {
      msg = JSON.parse(raw) as LobbyClientMsg;
    } catch {
      return;
    }
    if (msg?.t !== 'seek') return;
    if (typeof msg.pid !== 'string' || !PID_RE.test(msg.pid) || !(msg.tc === null || isTimeControl(msg.tc))) {
      this.send(ws, { t: 'error', code: 'bad-seek' });
      return;
    }
    // 同一台设备开了两个页面：只留新的
    for (const w of this.ctx.getWebSockets()) {
      const a = w.deserializeAttachment() as Attachment | null;
      if (w !== ws && a?.seek?.pid === msg.pid) {
        w.serializeAttachment({ ...a, seek: null } satisfies Attachment);
        this.send(w, { t: 'error', code: 'replaced' });
        w.close(4000, 'replaced');
      }
    }
    const att = ws.deserializeAttachment() as Attachment;
    const r = await this.rating(msg.pid);
    ws.serializeAttachment({
      ...att,
      seek: { pid: msg.pid, tc: msg.tc, r: r.r, since: Date.now(), name: cleanName(msg.name) ?? undefined },
    } satisfies Attachment);
    await this.match();
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // 已经关了
    }
    await this.status(ws);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.status(ws);
  }

  async alarm(): Promise<void> {
    await this.match();
  }

  private send(ws: WebSocket, msg: LobbyServerMsg): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // 已断开
    }
  }

  private seekers(exclude?: WebSocket): { ws: WebSocket; s: Seeker & { name?: string } }[] {
    const out: { ws: WebSocket; s: Seeker & { name?: string } }[] = [];
    for (const w of this.ctx.getWebSockets()) {
      if (w === exclude) continue;
      const a = w.deserializeAttachment() as Attachment | null;
      if (a?.seek) out.push({ ws: w, s: { id: a.id, ...a.seek } });
    }
    return out;
  }

  private async match(): Promise<void> {
    if (this.matching) {
      this.again = true;
      return this.matching;
    }
    this.matching = (async () => {
      do {
        this.again = false;
        await this.matchOnce();
      } while (this.again);
    })();
    try {
      await this.matching;
    } finally {
      this.matching = null;
    }
  }

  /** 配对，给配上的人建房间；没配上的人告诉他现在有几个人在等 */
  private async matchOnce(): Promise<void> {
    const list = this.seekers();
    const now = Date.now();
    const byId = new Map(list.map((x) => [x.s.id, x]));
    for (const [a, b] of pickPairs(list.map((x) => x.s), now)) {
      const wa = byId.get(a.id);
      const wb = byId.get(b.id);
      if (!wa || !wb) continue;
      // 随机定谁摆开局（先坐黑）
      const [first, second] = Math.random() < 0.5 ? [wa, wb] : [wb, wa];
      const ra = await this.rating(first.s.pid);
      const rb = await this.rating(second.s.pid);
      const cfg: RoomCfg = { tc: a.tc, rule: 'renju', rated: true, kind: 'match' };
      const init: MatchInit = {
        cfg,
        black: { pid: first.s.pid, name: first.s.name, r: ra.r, n: ra.n },
        white: { pid: second.s.pid, name: second.s.name, r: rb.r, n: rb.n },
      };
      const id = roomId();
      const res = await this.env.ROOMS.get(this.env.ROOMS.idFromName(id)).fetch('https://room/init', {
        method: 'POST',
        body: JSON.stringify(init),
      });
      if (!res.ok) continue;
      for (const x of [first, second]) {
        x.ws.serializeAttachment({ id: x.s.id, seek: null } satisfies Attachment);
        this.send(x.ws, { t: 'matched', room: id });
        byId.delete(x.s.id);
      }
    }
    await this.status();
  }

  /** 告诉还在等的人：自己的等级分、同一时限有几个人在等；有人在等就定时再配 */
  private async status(exclude?: WebSocket): Promise<void> {
    const list = this.seekers(exclude);
    const counts = new Map<TimeControl | null, number>();
    for (const x of list) counts.set(x.s.tc, (counts.get(x.s.tc) ?? 0) + 1);
    for (const x of list) {
      const r = await this.rating(x.s.pid);
      const others = [...counts].filter(([tc]) => tc !== x.s.tc).map(([tc, n]) => ({ tc, n }));
      this.send(x.ws, { t: 'seeking', r: r.r, n: r.n, waiting: (counts.get(x.s.tc) ?? 1) - 1, others });
    }
    if (list.length) await this.ctx.storage.setAlarm(Date.now() + TICK_MS);
  }
}
