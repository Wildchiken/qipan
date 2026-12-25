// 快速匹配的排队：全站只有一份，不跟着页面走。
// 在等待页排队时可以先去和电脑下（/ai）、看规则，排队不断；配上了由 main.ts 直接带进对局。

import { isTimeControl, type LobbyServerMsg, type TimeControl } from '../shared/protocol.ts';
import { Pulse } from './pulse.ts';
import { loadRating, playerId, saveRating, type LocalRating } from '../store/player.ts';
import { settings } from '../store/settings.ts';

/** 'none' 表示不计时 */
export type MatchTc = TimeControl | 'none';
const tcOf = (tc: MatchTc): TimeControl | null => (tc === 'none' ? null : tc);

/** 排队时可以待的页面；去别的页面就不排了 */
export const queueStays = (path: string): boolean => path === '/match' || path === '/ai' || path === '/rules/gomoku';

class Matcher {
  tc: MatchTc = '5+5';
  /** 从什么时候开始等 */
  since = 0;
  active = false;
  rating: LocalRating | null = loadRating();
  /** 同一时限还有几个人在等（null：还没连上） */
  waiting: number | null = null;
  /** 别的时限有几个人在等 */
  others: { tc: MatchTc; n: number }[] = [];
  error: '' | 'lobby' | 'replaced' = '';
  onMatched: (room: string) => void = () => undefined;
  private readonly subs = new Set<() => void>();
  private ws: WebSocket | null = null;
  private retry = 0;
  private retryTimer = 0;
  private pulse: Pulse | null = null;

  subscribe(f: () => void): () => void {
    this.subs.add(f);
    return () => this.subs.delete(f);
  }

  private emit(): void {
    for (const f of [...this.subs]) f();
  }

  /** 开始排队；已经在排同一个时限就接着排，不重新计时 */
  start(tc: MatchTc): void {
    if (this.active && this.tc === tc) return;
    this.close();
    this.tc = tc;
    this.since = Date.now();
    this.active = true;
    this.waiting = null;
    this.others = [];
    this.error = '';
    this.retry = 0;
    this.connect();
    this.emit();
  }

  stop(): void {
    if (!this.active && !this.error) return;
    this.close();
    this.active = false;
    this.error = '';
    this.emit();
  }

  /** 名字改了：用新名字重新排，已等的时间照算 */
  requeue(): void {
    if (!this.active) return;
    this.close();
    this.connect();
  }

  private close(): void {
    clearTimeout(this.retryTimer);
    this.pulse?.stop();
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  private connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/lobby/ws`);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.retry = 0;
      this.error = '';
      ws.send(JSON.stringify({ t: 'seek', pid: playerId(), tc: tcOf(this.tc), name: settings().nickname ?? undefined }));
      this.pulse?.stop();
      this.pulse = new Pulse(ws, gone);
      this.emit();
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.pulse?.heard();
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      let msg: LobbyServerMsg;
      try {
        msg = JSON.parse(e.data) as LobbyServerMsg;
      } catch {
        return;
      }
      if (msg.t === 'seeking') {
        this.rating = { r: msg.r, n: msg.n };
        saveRating(this.rating);
        this.waiting = msg.waiting;
        this.others = (msg.others ?? []).map((o) => ({ tc: isTimeControl(o.tc) ? o.tc : 'none', n: o.n }));
        this.emit();
      } else if (msg.t === 'matched') {
        this.close();
        this.active = false;
        this.onMatched(msg.room);
        this.emit();
      } else if (msg.t === 'error' && msg.code === 'replaced') {
        this.close();
        this.active = false;
        this.error = 'replaced';
        this.emit();
      }
    };
    ws.onclose = () => gone();
    const gone = () => {
      if (this.ws !== ws) return;
      this.pulse?.stop();
      this.ws = null;
      ws.close();
      this.error = 'lobby';
      this.waiting = null;
      this.others = [];
      this.emit();
      this.retryTimer = window.setTimeout(() => this.connect(), Math.min(8000, 500 * 2 ** this.retry++));
    };
  }
}

export const matcher = new Matcher();
