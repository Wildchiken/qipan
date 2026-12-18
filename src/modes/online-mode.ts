// 联机对局：通过链接约朋友。不需要账号，用本机生成的随机编号认人，
// 所以关掉页面再打开同一个链接，还是原来的座位。

import { t } from '../i18n.ts';
import { BLACK, WHITE, canPlay, colorOfMove, replay, type Color } from '../game/rules.ts';
import { PING, type ClientMsg, type RoomView, type Seat } from '../shared/protocol.ts';
import { GameScreen, type ActionDef, type GameViewModel, type Notice, type PlayerLine } from '../ui/game-screen.ts';
import type { ColorChoice } from './ai-mode.ts';
import type { Navigate, Screen } from './types.ts';
import { ensureNickname } from '../ui/name-sheet.ts';
import { settings } from '../store/settings.ts';
import { saveRecord } from '../store/records.ts';
import { finishedGameActions } from './game-source.ts';
import { durationText } from './format.ts';

const PID_KEY = 'qipan.pid';

function randomId(len: number, alphabet: string): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

/** 给朋友的房间号：去掉容易看错的字符 */
export function newRoomId(): string {
  return randomId(10, 'abcdefghijkmnpqrstuvwxyz23456789');
}

function playerId(): string {
  try {
    const saved = localStorage.getItem(PID_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,64}$/.test(saved)) return saved;
    const id = randomId(24, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789');
    localStorage.setItem(PID_KEY, id);
    return id;
  } catch {
    return randomId(24, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789');
  }
}

const seatColor = (seat: Seat): Color => (seat === 'black' ? BLACK : WHITE);
const otherSeat = (seat: Seat): Seat => (seat === 'black' ? 'white' : 'black');

type Conn = 'connecting' | 'open' | 'retrying';

export class OnlineMode implements Screen {
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private readonly pid = playerId();
  private ws: WebSocket | null = null;
  private conn: Conn = 'connecting';
  private view: RoomView | null = null;
  private pendingMove = false;
  private retry = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private disposed = false;
  /** 每一盘第一次看到它在进行中的时间（算用时） */
  private readonly gameStart = new Map<number, number>();
  private readonly saved = new Set<number>();

  constructor(
    private readonly nav: Navigate,
    private readonly roomId: string,
    private readonly want: ColorChoice | null,
  ) {
    this.screen = new GameScreen({ onPlay: (i) => this.play(i), onBack: () => nav('/'), nav });
    this.el = this.screen.el;
    this.render();
    ensureNickname(this.el, () => this.connect());
  }

  private get shareUrl(): string {
    return `${location.origin}/r/${this.roomId}`;
  }

  private connect(): void {
    if (this.disposed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${this.roomId}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.conn = 'open';
      this.send({ t: 'hello', pid: this.pid, want: this.want ?? undefined, name: settings().nickname ?? undefined });
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(PING);
      }, 25_000);
      this.render();
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      let msg: RoomView | { t: string };
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.t === 'state') {
        this.view = msg as RoomView;
        this.pendingMove = false;
        this.track(this.view);
        this.render();
      }
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.disposed || this.ws !== ws) return;
      this.conn = 'retrying';
      this.pendingMove = false;
      this.render();
      const wait = Math.min(8000, 500 * 2 ** this.retry++);
      this.retryTimer = window.setTimeout(() => this.connect(), wait);
    };
  }

  /** 记开局时间；一盘结束时存进对局记录（只存自己下的，观战不存） */
  private track(v: RoomView): void {
    if (!this.gameStart.has(v.game)) this.gameStart.set(v.game, Date.now());
    const seat = this.mySeat;
    if (v.status !== 'ended' || !v.result || !seat || this.saved.has(v.game)) return;
    this.saved.add(v.game);
    const opp = otherSeat(seat);
    saveRecord({
      id: `${this.roomId}-${v.game}`,
      mode: 'online',
      moves: [...v.moves],
      result: v.result,
      me: seatColor(seat),
      opponent: v.names?.[opp] ?? undefined,
      startedAt: this.gameStart.get(v.game) ?? Date.now(),
      endedAt: Date.now(),
    });
  }

  private send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private get mySeat(): Seat | null {
    const you = this.view?.you;
    return you === 'black' || you === 'white' ? you : null;
  }

  private canMove(): boolean {
    const v = this.view;
    const seat = this.mySeat;
    return (
      !!v &&
      !!seat &&
      this.conn === 'open' &&
      !this.pendingMove &&
      v.status === 'playing' &&
      !v.undo &&
      colorOfMove(v.moves.length) === seatColor(seat)
    );
  }

  private play(idx: number): void {
    const v = this.view;
    if (!v || !this.canMove() || !canPlay(replay(v.moves).board, idx)) return;
    this.pendingMove = true;
    // 先在本地显示，服务器确认后以服务器为准
    this.view = { ...v, moves: [...v.moves, idx] };
    this.render();
    this.send({ t: 'move', idx, n: v.moves.length });
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const v = this.view;
    const seat = this.mySeat;
    const moves = v?.moves ?? [];
    const turn = colorOfMove(moves.length);
    const playing = v?.status === 'playing';

    const line = (s: Seat, isMe: boolean): PlayerLine => {
      const color = seatColor(s);
      const seated = v?.seated[s] ?? false;
      let status = '';
      if (v && !v.result) {
        if (!seated) status = t('waitingFriend');
        else if (!v.online[s]) status = t('offline');
        else if (playing && turn === color) status = isMe ? t('yourTurn') : t('opponentTurn');
      }
      const name = isMe ? (settings().nickname ?? t('you')) : (v?.names?.[s] ?? (seat ? t('friend') : s === 'black' ? t('blackPlayer') : t('whitePlayer')));
      const side = color === BLACK ? t('playsBlack') : t('playsWhite');
      return {
        label: name,
        avatar: [...name][0],
        color,
        sub: seated && !isMe ? `${side} · ${v?.online[s] ? t('online') : t('offline')}` : side,
        status,
        presence: seated && !isMe ? (v?.online[s] ? 'online' : 'offline') : undefined,
        active: playing && turn === color,
        mine: isMe,
      };
    };

    const bottomSeat: Seat = seat ?? 'black';
    const topSeat = otherSeat(bottomSeat);

    let notice: Notice | null = null;
    if (this.conn === 'connecting' && !v) notice = { text: t('connecting') };
    else if (this.conn === 'retrying') notice = { text: this.retry > 4 ? t('roomError') : t('reconnecting') };
    else if (v && !seat) notice = { text: t('spectating') };
    else if (v && seat && v.undo) {
      notice =
        v.undo === seat
          ? { text: t('undoRequested') }
          : {
              text: t('undoAsked'),
              actions: [
                { id: 'accept-undo', label: t('accept'), primary: true, onClick: () => this.send({ t: 'undo-reply', ok: true }) },
                { id: 'decline-undo', label: t('decline'), onClick: () => this.send({ t: 'undo-reply', ok: false }) },
              ],
            };
    } else if (v && seat && v.status === 'ended') {
      if (v.rematch[seat]) notice = { text: t('rematchOffered') };
      else if (v.rematch[otherSeat(seat)]) {
        notice = {
          text: t('rematchAsked'),
          actions: [{ id: 'accept-rematch', label: t('accept'), primary: true, onClick: () => this.send({ t: 'rematch' }) }],
        };
      }
    } else if (v && seat && v.seated[otherSeat(seat)] && !v.online[otherSeat(seat)] && playing) {
      notice = { text: t('opponentOffline') };
    }
    if (v && v.spectators > 0 && !notice) notice = { text: t('spectators', { n: v.spectators }) };

    let resultText: string | undefined;
    let resultSub: string | undefined;
    const r = v?.result ?? null;
    if (r) {
      if (seat) {
        const mine = seatColor(seat);
        resultText = r.winner === 0 ? t('draw') : r.winner === mine ? t('youWin') : t('youLose');
        resultSub =
          r.reason === 'five' ? t('byFive') : r.reason === 'resign' ? (r.winner === mine ? t('byResign') : t('youResigned')) : t('boardFull');
        resultSub += ` · ${t('movesCount', { n: moves.length })}`;
        const t0 = v ? this.gameStart.get(v.game) : undefined;
        if (t0 && v && this.saved.has(v.game)) resultSub += ` · ${t('timeUsed', { t: durationText(Date.now() - t0) })}`;
      } else {
        resultText = r.winner === BLACK ? t('blackWins') : r.winner === WHITE ? t('whiteWins') : t('draw');
        resultSub =
          r.reason === 'five' ? t('byFive') : r.reason === 'resign' ? (r.winner === BLACK ? t('whiteResigned') : t('blackResigned')) : t('boardFull');
      }
    }

    const actions: ActionDef[] = [];
    if (seat && playing) {
      actions.push(
        {
          id: 'undo',
          label: t('requestUndo'),
          icon: 'undo',
          onClick: () => this.send({ t: 'undo' }),
          disabled: !!v?.undo || !moves.some((_, i) => colorOfMove(i) === seatColor(seat)),
        },
        {
          id: 'resign',
          label: t('resign'),
          icon: 'resign',
          onClick: () => this.screen.ask(t('confirmResign'), t('resign'), () => this.send({ t: 'resign' })),
        },
      );
    }
    const endActions: ActionDef[] = [];
    if (seat && !v?.rematch[seat]) {
      endActions.push({ id: 'rematch', label: t('rematch'), primary: true, onClick: () => this.send({ t: 'rematch' }) });
    }
    if (seat && v && this.saved.has(v.game)) {
      const fin = finishedGameActions(`${this.roomId}-${v.game}`, () => this.el, this.nav);
      endActions.push({ ...fin.analysis, primary: endActions.length === 0 }, fin.share);
    } else {
      endActions.push({ id: 'review', label: t('review'), primary: endActions.length === 0, onClick: () => this.screen.showMove(0) });
    }
    endActions.push({ id: 'home', label: t('home'), onClick: () => this.nav('/') });

    const waiting = !!v && !!seat && !v.seated[otherSeat(seat)];
    const vm: GameViewModel = {
      title: t('playFriend'),
      moves,
      result: r,
      resultText,
      resultSub,
      perspective: seat ? seatColor(seat) : undefined,
      canPlay: this.canMove(),
      turnColor: turn,
      top: line(topSeat, false),
      bottom: line(bottomSeat, !!seat),
      actions,
      endActions,
      notice,
      share: waiting || (!v && this.want) ? this.shareUrl : null,
    };
    this.screen.render(vm);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    this.screen.dispose();
  }
}
