// 联机对局：约朋友（链接）和快速匹配都走这里。不需要账号，用本机生成的随机编号认人，
// 所以关掉页面再打开同一个链接，还是原来的座位。
// 规则、计时、Swap2 都由服务器判定（src/shared/room-logic.ts），这里只负责显示和发操作。

import { t, type Key } from '../i18n.ts';
import { BLACK, WHITE, colorOfMove, forbiddenPoints, legalFor, replay, type Color, type Rule } from '../game/rules.ts';
import {
  PHRASES,
  PING,
  MATCH_ROOM_LEN,
  tcMs,
  type ClientMsg,
  type OpeningPick,
  type Phrase,
  type RoomView,
  type SayMsg,
  type Seat,
  type TimeControl,
} from '../shared/protocol.ts';
import { GameScreen, type ActionDef, type ChoiceDef, type GameViewModel, type Notice, type PlayerLine } from '../ui/game-screen.ts';
import type { ColorChoice } from './ai-mode.ts';
import type { Navigate, Screen } from './types.ts';
import { ensureNickname } from '../ui/name-sheet.ts';
import { settings } from '../store/settings.ts';
import { saveRecord } from '../store/records.ts';
import { finishedGameActions } from './game-source.ts';
import { durationText } from './format.ts';
import { playerId, randomId, saveRating } from '../store/player.ts';
import { h } from '../ui/dom.ts';
import { SIZE } from '../game/rules.ts';
import { isLegal, type GoCfg } from '../go/rules.ts';
import { GoTimeline, ghostHint, goSubtitle, takeStampText } from '../go/view.ts';

/** 给朋友的房间号：去掉容易看错的字符 */
export function newRoomId(): string {
  return randomId(10, 'abcdefghijkmnpqrstuvwxyz23456789');
}

const seatColor = (seat: Seat): Color => (seat === 'black' ? BLACK : WHITE);
const otherSeat = (seat: Seat): Seat => (seat === 'black' ? 'white' : 'black');

/** 规则和时限的一行说明 */
export function cfgText(rule: Rule, tc: TimeControl | null): string {
  const r = rule === 'renju' ? t('ruleRenju') : t('ruleFree');
  if (!tc) return `${r} · ${t('untimed')}`;
  const [base, inc] = tcMs(tc);
  return `${r} · ${t('tcText', { m: base / 60_000, s: inc / 1000 })}`;
}

type Conn = 'connecting' | 'open' | 'retrying';

export interface RoomSetup {
  want: ColorChoice | null;
  tc?: TimeControl | null;
  rule?: Rule;
  /** 从快速匹配进来的（房间状态到之前标题就显示"快速匹配"） */
  match?: boolean;
  /** 建吃子围棋的房间 */
  go?: GoCfg;
}

export class OnlineMode implements Screen {
  /** 外层容器：知道是围棋几路后要换一块棋盘，所以对局页面放在里面 */
  readonly el = h('div', { class: 'screen-host' });
  private screen!: GameScreen;
  private boardSize = 0;
  /** 围棋：按手数算局面 */
  private goTl: GoTimeline | null = null;
  private libs = false;
  /** 快速匹配的房间：刷新后没有 ?m=1，看房间号长度也认得出 */
  private readonly isMatch: boolean;
  private readonly pid = playerId();
  private ws: WebSocket | null = null;
  private conn: Conn = 'connecting';
  private view: RoomView | null = null;
  /** 收到 view 的本机时间（时钟从这里往下走） */
  private receivedAt = 0;
  private pendingMove = false;
  private retry = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private tickTimer = 0;
  private disposed = false;
  /** 每一盘第一次看到它在进行中的时间（算用时） */
  private readonly gameStart = new Map<number, number>();
  private readonly saved = new Set<number>();
  /** 快捷短语气泡 */
  private readonly bubbles: Partial<Record<Seat, { text: string; timer: number }>> = {};
  private saidAt = 0;
  /** 禁手点缓存（同一局面不重复算） */
  private bannedKey = '';
  private bannedCache: number[] = [];

  constructor(
    private readonly nav: Navigate,
    private readonly roomId: string,
    private readonly setup: RoomSetup,
  ) {
    this.isMatch = !!setup.match || roomId.length === MATCH_ROOM_LEN;
    this.useBoard(setup.go?.size ?? SIZE);
    this.render();
    ensureNickname();
    this.connect();
  }

  /** 换一块指定路数的棋盘（第一次，或者进了别人建的围棋房间） */
  private useBoard(size: number): void {
    if (size === this.boardSize) return;
    this.screen?.dispose();
    this.boardSize = size;
    this.screen = new GameScreen({ onPlay: (i) => this.play(i), onBack: () => this.nav(this.goCfg ? '/go' : '/'), nav: this.nav, size });
    if (size !== SIZE) this.screen.el.classList.add('go');
    this.el.replaceChildren(this.screen.el);
  }

  private get goCfg(): GoCfg | null {
    return this.view ? (this.view.cfg.go ?? null) : (this.setup.go ?? null);
  }

  private get shareUrl(): string {
    // 备用域名在国内手机上常常打不开，给朋友的链接一律用正式网址（同一个房间）
    const origin = location.hostname.endsWith('.workers.dev') ? 'https://shoutan.mostone.net' : location.origin;
    return `${origin}/r/${this.roomId}`;
  }

  private connect(): void {
    if (this.disposed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/rooms/${this.roomId}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.conn = 'open';
      this.send({
        t: 'hello',
        pid: this.pid,
        want: this.setup.want ?? undefined,
        name: settings().nickname ?? undefined,
        tc: this.setup.tc,
        rule: this.setup.rule,
        go: this.setup.go ?? null,
        match: this.isMatch || undefined,
      });
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(PING);
      }, 25_000);
      this.render();
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      let msg: RoomView | SayMsg | { t: string };
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.t === 'state') {
        this.view = msg as RoomView;
        const go = this.view.cfg.go;
        if (go && !this.goTl) this.goTl = new GoTimeline(go.size);
        this.useBoard(go?.size ?? SIZE);
        this.receivedAt = Date.now();
        this.pendingMove = false;
        this.track(this.view);
        this.syncTick();
        this.render();
      } else if (msg.t === 'say') {
        this.showBubble(msg as SayMsg);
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

  private showBubble(m: SayMsg): void {
    if (!PHRASES.includes(m.k)) return;
    const old = this.bubbles[m.seat];
    if (old) clearTimeout(old.timer);
    const timer = window.setTimeout(() => {
      delete this.bubbles[m.seat];
      this.render();
    }, 3500);
    this.bubbles[m.seat] = { text: t(`ph_${m.k}` as Key), timer };
    this.render();
  }

  /** 对方掉线时每秒刷新倒计时 */
  private syncTick(): void {
    const v = this.view;
    const need = !!v && v.status === 'playing' && Object.keys(v.away).length > 0;
    if (need && !this.tickTimer) this.tickTimer = window.setInterval(() => this.render(), 1000);
    if (!need && this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = 0;
    }
  }

  /** 记开局时间；一盘结束时存进对局记录（只存自己下的，观战和取消的不存） */
  private track(v: RoomView): void {
    if (!this.gameStart.has(v.game)) this.gameStart.set(v.game, Date.now());
    const seat = this.mySeat;
    const mine = seat && v.ratings?.[seat];
    if (mine) saveRating({ r: mine.r, n: mine.n });
    if (v.status !== 'ended' || !v.result || !seat || this.saved.has(v.game) || v.result.reason === 'aborted') return;
    this.saved.add(v.game);
    const opp = otherSeat(seat);
    saveRecord({
      id: `${this.roomId}-${v.game}`,
      mode: 'online',
      moves: [...v.moves],
      result: v.result,
      me: seatColor(seat),
      opponent: v.names?.[opp] ?? undefined,
      rule: v.cfg.go ? undefined : v.cfg.rule,
      game: v.cfg.go ? 'go' : undefined,
      go: v.cfg.go ?? undefined,
      tc: v.cfg.tc,
      openEnd: v.openEnd || undefined,
      rated: v.cfg.rated || undefined,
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
      v.actor === seat &&
      v.opening !== 'choose' &&
      v.opening !== 'choose2'
    );
  }

  /** 现在黑棋的禁手点（职业规则、开局之后、轮到黑棋时才有） */
  private banned(v: RoomView): number[] {
    if (v.cfg.rule !== 'renju' || v.opening || v.status !== 'playing' || colorOfMove(v.moves.length) !== BLACK) return [];
    const key = `${v.game}:${v.moves.join(',')}`;
    if (key !== this.bannedKey) {
      this.bannedKey = key;
      this.bannedCache = forbiddenPoints(replay(v.moves).board);
    }
    return this.bannedCache;
  }

  private play(idx: number): void {
    const v = this.view;
    if (!v || !this.canMove()) return;
    if (v.cfg.go && this.goTl) {
      this.goTl.setMoves(v.moves);
      if (!isLegal(this.goTl.last, idx)) return;
    } else {
      const color = colorOfMove(v.moves.length);
      if (!legalFor(replay(v.moves).board, idx, color, v.opening ? 'free' : v.cfg.rule)) return;
    }
    this.pendingMove = true;
    // 先在本地显示，服务器确认后以服务器为准
    this.view = { ...v, moves: [...v.moves, idx] };
    this.render();
    this.send({ t: 'move', idx, n: v.moves.length });
  }

  private say(k: string): void {
    if (Date.now() - this.saidAt < 2000) return;
    this.saidAt = Date.now();
    this.send({ t: 'say', k: k as Phrase });
    this.render();
    window.setTimeout(() => this.render(), 2050);
  }

  rerender(): void {
    this.render();
  }

  /** Swap2 轮到我做选择时的选项 */
  private openingChoices(v: RoomView, seat: Seat): GameViewModel['choices'] {
    if (v.actor !== seat || (v.opening !== 'choose' && v.opening !== 'choose2')) return null;
    const pick = (p: OpeningPick) => () => this.send({ t: 'choose', pick: p });
    const opp = v.names[otherSeat(seat)] ?? t('opponent');
    const second = v.opening === 'choose2';
    const items: ChoiceDef[] = [
      { id: 'black', label: t('pickBlack'), sub: second ? t('pickBlack2Sub') : t('pickBlackSub'), mark: 'black', onClick: pick('black') },
      { id: 'white', label: t('pickWhite'), sub: second ? t('pickWhite2Sub') : t('pickWhiteSub'), mark: 'white', onClick: pick('white') },
    ];
    if (!second) items.push({ id: 'place2', label: t('pickPlace2'), sub: t('pickPlace2Sub'), mark: 'plus', primary: true, onClick: pick('place2') });
    return { text: second ? t('swapChoose2Me') : t('swapChooseMe', { name: opp }), help: t('swap2Help'), items };
  }

  private resultTexts(v: RoomView, seat: Seat | null): { text: string; sub: string } {
    const r = v.result!;
    const moves = v.moves.length;
    if (r.reason === 'aborted') return { text: t('aborted'), sub: t('abortedSub') };
    const loser: Color | 0 = r.winner === 0 ? 0 : r.winner === BLACK ? WHITE : BLACK;
    const byReason = (won: boolean, mineKey: Key, theirsKey: Key, blackKey: Key, whiteKey: Key) =>
      seat ? (won ? t(theirsKey) : t(mineKey)) : loser === BLACK ? t(blackKey) : t(whiteKey);
    let text: string;
    if (seat) {
      const me = seatColor(seat);
      text = r.winner === 0 ? t('draw') : r.winner === me ? t('youWin') : t('youLose');
    } else {
      text = r.winner === BLACK ? t('blackWins') : r.winner === WHITE ? t('whiteWins') : t('draw');
    }
    const won = !!seat && r.winner === seatColor(seat);
    let sub: string;
    switch (r.reason) {
      case 'five':
        sub = t('byFive');
        break;
      case 'resign':
        sub = byReason(won, 'youResigned', 'byResign', 'blackResigned', 'whiteResigned');
        break;
      case 'timeout':
        sub = byReason(won, 'youTimeout', 'byTimeout', 'blackTimeout', 'whiteTimeout');
        break;
      case 'abandon':
        sub = byReason(won, 'youAbandon', 'byAbandon', 'blackAbandon', 'whiteAbandon');
        break;
      case 'agreed':
        sub = t('byAgreement');
        break;
      case 'capture':
        sub = t('goByCapture', { n: v.cfg.go?.target ?? 0 });
        break;
      case 'noMoves':
        sub = t('goNoMoves');
        break;
      default:
        sub = t('boardFull');
    }
    if (v.cfg.go && this.goTl) {
      const cap = this.goTl.last.captures;
      sub += ` · ${t('blackStones')} ${cap[BLACK]} : ${cap[WHITE]} ${t('whiteStones')}`;
    }
    sub += ` · ${t('movesCount', { n: moves })}`;
    if (seat) {
      const t0 = this.gameStart.get(v.game);
      if (t0 && this.saved.has(v.game)) sub += ` · ${t('timeUsed', { t: durationText(Date.now() - t0) })}`;
      const rt = v.ratings?.[seat];
      if (rt?.d !== undefined) sub += ` · ${t('ratingChange', { r: rt.r, d: rt.d >= 0 ? `+${rt.d}` : String(rt.d) })}`;
    }
    return { text, sub };
  }

  private render(): void {
    const v = this.view;
    const seat = this.mySeat;
    const moves = v?.moves ?? [];
    const turn = colorOfMove(moves.length);
    const playing = v?.status === 'playing';
    const go = this.goCfg;
    const tl = go ? this.goTl : null;
    tl?.setMoves(moves);

    // 匹配房间已经清掉了（隔了几天再打开）：说清楚，给一条重新匹配的路
    const gone = this.isMatch && !!v && v.cfg.kind !== 'match';

    const line = (s: Seat, isMe: boolean): PlayerLine => {
      const color = seatColor(s);
      const seated = v?.seated[s] ?? false;
      let status = '';
      if (v && !v.result) {
        if (!seated) status = this.isMatch ? '' : t('waitingFriend');
        else if (!v.online[s] && v.status === 'waiting') status = t('entering');
        else if (!v.online[s]) status = t('offline');
        else if (playing && v.actor === s) status = isMe ? t('yourTurn') : t('opponentTurn');
      }
      const name = isMe
        ? (settings().nickname ?? t('you'))
        : (v?.names?.[s] ?? (seat ? (this.isMatch ? t('opponent') : t('friend')) : s === 'black' ? t('blackPlayer') : t('whitePlayer')));
      let sub = color === BLACK ? t('playsBlack') : t('playsWhite');
      const rt = v?.ratings?.[s];
      if (rt) sub += ` · ${rt.r}`;
      if (seated && !isMe) sub += ` · ${v?.online[s] ? t('online') : t('offline')}`;
      const c = v?.clock;
      return {
        label: name,
        avatar: [...name][0],
        color,
        sub,
        status: c && seated && v?.online[s] ? '' : status,
        presence: seated && !isMe ? (v?.online[s] ? 'online' : 'offline') : undefined,
        active: playing && v?.actor === s,
        mine: isMe,
        clock: c ? { ms: c.left[s], at: this.receivedAt, running: playing && c.running === s } : null,
        bubble: this.bubbles[s]?.text ?? null,
        tally:
          go && tl && !c
            ? { n: Math.min(tl.last.captures[color], go.target), of: go.target, stone: color === BLACK ? WHITE : BLACK, near: !v?.result && go.target - tl.last.captures[color] === 1 }
            : null,
      };
    };

    const bottomSeat: Seat = seat ?? 'black';
    const topSeat = otherSeat(bottomSeat);
    const opp = seat ? otherSeat(seat) : null;

    let notice: Notice | null = null;
    let choices: GameViewModel['choices'] = null;
    if (this.conn === 'connecting' && !v) notice = { text: t('connecting') };
    else if (this.conn === 'retrying')
      notice =
        this.retry > 4
          ? { text: t('roomError'), error: t('errBrushNet'), actions: [{ id: 'retry', label: t('retry'), primary: true, onClick: () => location.reload() }, { id: 'home', label: t('home'), onClick: () => this.nav(this.goCfg ? '/go' : '/') }] }
          : { text: t('reconnecting') };
    else if (gone)
      notice = {
        text: t('matchGone'),
        error: t('errBrushGone'),
        actions: [
          { id: 'match-again', label: t('quickMatch'), primary: true, onClick: () => this.nav('/match', true) },
          { id: 'home', label: t('home'), onClick: () => this.nav('/') },
        ],
      };
    else if (v && seat && this.isMatch && v.status === 'waiting') notice = { text: t('matchEntering') };
    else if (v && !seat) 
      notice = v.canSit
        ? { text: t('seatOpen'), actions: [{ id: 'sit', label: t('sitDown'), primary: true, onClick: () => this.send({ t: 'sit', name: settings().nickname ?? undefined }) }] }
        : { text: v.cfg.kind === 'friend' && v.status === 'playing' ? t('roomFull') : t('spectating') };
    else if (v && seat && opp && playing) {
      const awayMs = v.away[opp];
      if (v.undo) {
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
      } else if (v.draw) {
        notice =
          v.draw === seat
            ? { text: t('drawOffered') }
            : {
                text: t('drawAsked'),
                actions: [
                  { id: 'accept-draw', label: t('accept'), primary: true, onClick: () => this.send({ t: 'draw-reply', ok: true }) },
                  { id: 'decline-draw', label: t('decline'), onClick: () => this.send({ t: 'draw-reply', ok: false }) },
                ],
              };
      } else if (v.opening) {
        choices = this.openingChoices(v, seat);
        if (!choices) {
          const mine = v.actor === seat;
          const key: Key =
            v.opening === 'place3'
              ? mine
                ? 'swapPlace3Me'
                : 'swapPlace3Them'
              : v.opening === 'place2'
                ? mine
                  ? 'swapPlace2Me'
                  : 'swapPlace2Them'
                : 'swapWaitPick';
          notice = { text: t(key) };
        }
      } else if (awayMs !== undefined) {
        const left = Math.max(0, Math.ceil((awayMs - (Date.now() - this.receivedAt)) / 1000));
        notice = { text: t('awayCountdown', { s: left }) };
      } else if (v.seated[opp] && !v.online[opp]) {
        notice = { text: t('opponentOffline') };
      }
    } else if (v && seat && v.status === 'ended' && v.result?.reason !== 'aborted') {
      if (v.rematch[seat]) notice = { text: t('rematchOffered') };
      else if (v.rematch[otherSeat(seat)]) {
        notice = {
          text: t('rematchAsked'),
          actions: [{ id: 'accept-rematch', label: t('accept'), primary: true, onClick: () => this.send({ t: 'rematch' }) }],
        };
      }
    }
    if (v && v.spectators > 0 && !notice && !choices) notice = { text: t('spectators', { n: v.spectators }) };

    const r = v?.result ?? null;
    const rt = v && r ? this.resultTexts(v, seat) : null;

    const actions: ActionDef[] = [];
    if (seat && playing && v) {
      if (!v.cfg.tc && !v.cfg.rated) {
        actions.push({
          id: 'undo',
          label: t('requestUndo'),
          icon: 'undo',
          onClick: () => this.send({ t: 'undo' }),
          disabled: !!v.undo || !!v.opening || !moves.some((_, i) => colorOfMove(i) === seatColor(seat)),
        });
      }
      if (go) actions.push({ id: 'libs', label: t('seeLibs'), icon: 'libs', pressed: this.libs, onClick: () => ((this.libs = !this.libs), this.render()) });
      actions.push(
        {
          id: 'draw',
          label: t('offerDraw'),
          icon: 'draw',
          onClick: () => this.screen.ask(t('offerDraw'), t('offerDraw'), () => this.send({ t: 'draw' })),
          disabled: !!v.draw || !!v.opening,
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
    const aborted = r?.reason === 'aborted';
    if (seat && v && !aborted && !v.rematch[seat]) {
      endActions.push({ id: 'rematch', label: t('rematch'), primary: true, onClick: () => this.send({ t: 'rematch' }) });
    }
    if (seat && v && this.saved.has(v.game)) {
      const fin = finishedGameActions(`${this.roomId}-${v.game}`, () => this.el, this.nav);
      if (!go) endActions.push({ ...fin.analysis, primary: endActions.length === 0 });
      endActions.push(fin.share);
    } else if (!aborted) {
      endActions.push({ id: 'review', label: t('review'), primary: endActions.length === 0, onClick: () => this.screen.showMove(0) });
    }
    if (v?.cfg.kind === 'match') {
      const tc = v.cfg.tc ?? 'none';
      endActions.push({ id: 'match-again', label: t('quickMatch'), primary: endActions.length === 0, onClick: () => this.nav(`/match?tc=${encodeURIComponent(tc)}`) });
    }
    endActions.push({ id: 'home', label: t('home'), onClick: () => this.nav(go ? '/go' : '/') });

    const waiting = !!v && !!seat && !v.seated[otherSeat(seat)];
    const kind = this.isMatch ? 'match' : (v?.cfg.kind ?? 'friend');
    let title = kind === 'match' ? t('quickMatch') : go ? `${t('goTitle')} · ${t('playFriend')}` : t('playFriend');
    if (v && v.game > 1) title += ` · ${t('gameN', { n: v.game })}`;
    const score = v && (v.game > 1 || v.score.black || v.score.white) ? `${v.score[bottomSeat]} : ${v.score[topSeat]}` : undefined;
    const rule = v?.cfg.rule ?? this.setup.rule ?? 'free';

    const vm: GameViewModel = {
      title,
      subtitle: gone ? undefined : go ? goSubtitle(go.size, go.target) : cfgText(rule, v ? v.cfg.tc : (this.setup.tc ?? null)),
      docTitle: go ? `${title} · ${t('gameGo')}` : undefined,
      positionAt: tl ? (n) => tl.position(n, this.libs) : undefined,
      ghostHint: tl && go ? (idx) => ghostHint(tl.last, idx, go.target) : undefined,
      stamp: tl && tl.last.lastTaken.length ? { key: moves.length, text: takeStampText(tl.last.lastTaken.length) } : null,
      moves,
      result: r,
      resultText: rt?.text,
      resultSub: rt?.sub,
      perspective: seat ? seatColor(seat) : undefined,
      canPlay: this.canMove(),
      turnColor: turn,
      top: line(topSeat, false),
      bottom: line(bottomSeat, !!seat),
      actions,
      endActions,
      notice,
      choices,
      // 二维码只给约朋友：匹配来的对手不用邀请
      share: kind === 'friend' && (waiting || (!v && this.setup.want)) && !(this.conn === 'retrying' && this.retry > 4) ? this.shareUrl : null,
      banned: v ? this.banned(v) : null,
      legend: rule === 'renju' || score ? { ban: rule === 'renju' && !r, score } : null,
      phrases:
        seat && v && v.seated[otherSeat(seat)] && !r
          ? {
              items: PHRASES.map((k) => ({ k, label: t(`ph_${k}` as Key) })),
              onSay: (k) => this.say(k),
              disabled: Date.now() - this.saidAt < 2000 || this.conn !== 'open',
            }
          : null,
    };
    this.screen.render(vm);
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    clearInterval(this.tickTimer);
    for (const b of Object.values(this.bubbles)) if (b) clearTimeout(b.timer);
    this.ws?.close();
    this.ws = null;
    this.screen.dispose();
  }
}
