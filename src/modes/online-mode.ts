// 联机对局：约朋友（链接）和快速匹配都走这里。不需要账号，用本机生成的随机编号认人，
// 所以关掉页面再打开同一个链接，还是原来的座位。
// 规则、计时、Swap2 都由服务器判定（src/shared/room-logic.ts），这里只负责显示和发操作。

import { Pulse } from './pulse.ts';
import { goHomePath } from '../go/go-mode.ts';
import { t, type Key } from '../i18n.ts';
import { BLACK, WHITE, colorOfMove, forbiddenPoints, legalFor, replay, type Color, type Rule } from '../game/rules.ts';
import {
  PHRASES,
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
import { otherSeat, seatColor } from '../shared/seats.ts';
import { GameScreen, type ActionDef, type ChoiceDef, type GameViewModel, type Notice, type PlayerLine } from '../ui/game-screen.ts';
import type { ColorChoice } from './ai-mode.ts';
import { delay, type Navigate, type Screen } from './types.ts';
import { ensureNickname } from '../ui/name-sheet.ts';
import { settings } from '../store/settings.ts';
import { listRecords, saveRecord } from '../store/records.ts';
import { finishedGameActions } from './game-source.ts';
import { durationText } from './format.ts';
import { playerId, randomId, saveRating } from '../store/player.ts';
import { copyText, h } from '../ui/dom.ts';
import { SIZE } from '../game/rules.ts';
import { KOMI, PASS, groupAt, countArea, isFull, isLegal, type GoCfg } from '../go/rules.ts';
import { GoTimeline, ghostHint, goGameTitle, goWinText, marginText, takeStampText } from '../go/view.ts';
import { KataClient } from '../go/katago/client.ts';
import { playCall } from '../ui/sound.ts';

/** 给朋友的房间号：去掉容易看错的字符 */
export function newRoomId(): string {
  return randomId(10, 'abcdefghijkmnpqrstuvwxyz23456789');
}

/** 规则和时限的一行说明 */
export function cfgText(rule: Rule, tc: TimeControl | null): string {
  const r = rule === 'renju' ? t('ruleRenju') : t('ruleFree');
  return `${r} · ${tc ? tcWords(tc) : t('untimed')}`;
}

function tcWords(tc: TimeControl): string {
  const [base, inc] = tcMs(tc);
  return t('tcText', { m: base / 60_000, s: inc / 1000 });
}

type Conn = 'connecting' | 'open' | 'retrying';

export interface RoomSetup {
  want: ColorChoice | null;
  tc?: TimeControl | null;
  rule?: Rule;
  /** 从快速匹配进来的（房间状态到之前标题就显示"快速匹配"） */
  match?: boolean;
  /** 建围棋的房间（目标 0 是完整围棋） */
  go?: GoCfg;
}

export class OnlineMode implements Screen {
  get back(): string {
    return this.homePath;
  }
  /** 外层容器：知道是围棋几路后要换一块棋盘，所以对局页面放在里面 */
  readonly el = h('div', { class: 'screen-host' });
  private screen!: GameScreen;
  private boardSize = 0;
  /** 围棋：按手数算局面 */
  private goTl: GoTimeline | null = null;
  private libs = false;
  /** 完整围棋数子：估计死子用的电脑，第一次数子时才开 */
  private kata: KataClient | null = null;
  /** 正在估计的是哪一次数子；loading 是模型下载进度 */
  private judging = '';
  private loading: number | null = null;
  /** 人不在这个页面时叫他回来：写在标签标题最前面 */
  private call = '';
  private callKey = '';
  /** 快速匹配的房间：刷新后没有 ?m=1，看房间号长度也认得出 */
  private readonly isMatch: boolean;
  private readonly pid = playerId();
  private ws: WebSocket | null = null;
  private conn: Conn = 'connecting';
  private view: RoomView | null = null;
  /** 收到 view 的本机时间（时钟从这里往下走） */
  private receivedAt = 0;
  private pendingMove = false;
  /** 最后发出去的一手；断线时没送到的话，连回来补发一次 */
  private sent: { idx: number; n: number; game: number } | null = null;
  private dropped = false;
  private retry = 0;
  private retryTimer = 0;
  private pulse: Pulse | null = null;
  private tickTimer = 0;
  private disposed = false;
  /** 每一盘第一次看到它在进行中的时间（算用时） */
  private readonly gameStart = new Map<number, number>();
  private readonly gameEnd = new Map<number, number>();
  private readonly saved = new Set<number>();
  /** 快捷短语气泡 */
  private readonly bubbles: Partial<Record<Seat, { text: string; timer: number }>> = {};
  private saidAt = 0;
  /** 已经把链接再发给走掉的朋友 */
  private called: '' | 'copied' | 'sent' = '';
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
    for (const [target, ev] of this.backEvents) target.addEventListener(ev, this.onBack);
  }

  private readonly backEvents = [
    [window, 'focus'],
    [window, 'pointerdown'],
    [document, 'visibilitychange'],
  ] as const;

  private readonly onBack = (): void => {
    if (!this.call || document.hidden) return;
    this.call = '';
    this.render();
  };

  /** 轮到我、对方在等我答复，而我在看别的窗口：响一声，标签标题写上 */
  private callBack(v: RoomView): void {
    const seat = this.mySeat;
    let key = '';
    if (seat && v.status === 'playing') {
      const asked = (v.undo && v.undo !== seat) || (v.draw && v.draw !== seat);
      if (asked) key = `ask:${v.game}:${v.moves.length}`;
      else if (v.scoring) key = v.scoring.agreed[seat] ? '' : `score:${v.game}:${v.scoring.rev}`;
      else if (v.actor === seat) key = `turn:${v.game}:${v.moves.length}:${v.opening ?? ''}`;
    }
    if (key === this.callKey) return;
    this.callKey = key;
    this.call = '';
    if (!key || (!document.hidden && document.hasFocus())) return;
    this.call = t(key.startsWith('turn') ? 'callTurn' : 'callAsk');
    playCall();
  }

  /** 完整围棋双方都停了一手：由最后停的那一方的电脑估计死子，发给两边（只要一边下载模型） */
  private judgeFailed = false;

  private async judge(v: RoomView): Promise<void> {
    const seat = this.mySeat;
    const key = v.scoring && !v.scoring.rev ? `${v.game}:${v.moves.length}` : '';
    if (key === this.judging) return;
    this.judging = '';
    this.loading = null;
    this.kata?.cancel();
    if (!key || !v.cfg.go || !seat) return;
    this.judging = key;
    // 对方那边迟迟没有结果（断网、关了页面）：换我来算
    if (colorOfMove(v.moves.length - 1) !== seatColor(seat)) await delay(12_000);
    if (this.judging !== key || this.disposed) return;
    this.kata ??= new KataClient();
    let dead: number[] = [];
    this.judgeFailed = false;
    try {
      const est = await this.kata.estimate(v.moves, v.cfg.go.size, (a, b) => {
        if (this.judging !== key) return;
        this.loading = Math.min(1, a / b);
        this.render();
      });
      dead = est.dead;
    } catch {
      // 模型没下载下来：从空的开始，两个人自己点
      this.judgeFailed = true;
    }
    if (this.judging !== key || this.disposed) return;
    this.loading = null;
    // 每块棋报一颗就够，服务器会补成整块
    const rest = new Set(dead);
    const board = this.goTl!.last.board;
    const heads: number[] = [];
    for (const i of dead) {
      if (!rest.has(i) || !board[i]) continue;
      heads.push(i);
      for (const q of groupAt(board, v.cfg.go.size, i).stones) rest.delete(q);
    }
    this.send({ t: 'guess', dead: heads });
  }

  /** 换一块指定路数的棋盘（第一次，或者进了别人建的围棋房间） */
  private useBoard(size: number): void {
    if (size === this.boardSize) return;
    this.screen?.dispose();
    this.boardSize = size;
    this.screen = new GameScreen({ onPlay: (i) => this.play(i), onBack: () => this.nav(this.homePath), nav: this.nav, size });
    if (size !== SIZE) this.screen.el.classList.add('go');
    this.el.replaceChildren(this.screen.el);
  }

  private get homePath(): string {
    return this.goCfg ? goHomePath(this.goCfg.target) : '/';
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
      this.pulse?.stop();
      this.pulse = new Pulse(ws, gone);
      this.render();
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.pulse?.heard();
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      let msg: RoomView | SayMsg | { t: string };
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (msg.t === 'state') {
        this.view = msg as RoomView;
        const me = this.mySeat;
        if (me && this.view.online[otherSeat(me)]) this.called = '';
        const go = this.view.cfg.go;
        if (go && !this.goTl) this.goTl = new GoTimeline(go.size);
        this.useBoard(go?.size ?? SIZE);
        this.receivedAt = Date.now();
        this.pendingMove = false;
        this.goTl?.setMoves(this.view.moves);
        this.track(this.view);
        this.syncTick();
        this.callBack(this.view);
        void this.judge(this.view);
        this.render();
        this.resend();
      } else if (msg.t === 'say') {
        this.showBubble(msg as SayMsg);
      }
    };
    ws.onclose = () => gone();
    const gone = () => {
      if (this.disposed || this.ws !== ws) return;
      this.pulse?.stop();
      this.ws = null;
      ws.close();
      this.conn = 'retrying';
      this.dropped = this.pendingMove;
      this.pendingMove = false;
      // 估计结果可能没送出去：重新连上以后再算一次
      this.judging = '';
      this.screen.unask();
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

  /** 对方掉线、数子等回应时每秒刷新倒计时 */
  private syncTick(): void {
    const v = this.view;
    const need = !!v && v.status === 'playing' && (Object.keys(v.away).length > 0 || v.scoring?.left != null);
    if (need && !this.tickTimer) this.tickTimer = window.setInterval(() => this.render(), 1000);
    if (!need && this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = 0;
    }
  }

  /** 记开局时间；一盘结束时存进对局记录（只存自己下的，观战和取消的不存） */
  private track(v: RoomView): void {
    // 进来时已经下完的，不知道是什么时候开始的
    if (!this.gameStart.has(v.game) && v.status !== 'ended') this.gameStart.set(v.game, Date.now());
    if (v.status === 'ended' && !this.gameEnd.has(v.game)) this.gameEnd.set(v.game, Date.now());
    const seat = this.mySeat;
    const mine = seat && v.ratings?.[seat];
    if (mine) saveRating({ r: mine.r, n: mine.n });
    if (v.status !== 'ended' || !v.result || !seat || this.saved.has(v.game) || v.result.reason === 'aborted') return;
    this.saved.add(v.game);
    // 下完后又进来的：早就存过了，别把当时的时间冲掉
    if (!this.gameStart.has(v.game) && listRecords().some((r) => r.id === `${this.roomId}-${v.game}`)) return;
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
      dead: v.dead ?? undefined,
      tc: v.cfg.tc,
      openEnd: v.openEnd || undefined,
      rated: v.cfg.rated || undefined,
      startedAt: this.gameStart.get(v.game) ?? Date.now(),
      endedAt: Date.now(),
    });
  }

  private send(msg: ClientMsg): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
    this.pulse?.check();
  }

  /** 请对方答应一件事：先在自己这边写上，不等服务器回话 */
  private request(kind: 'undo' | 'draw' | 'rematch'): void {
    const v = this.view;
    const seat = this.mySeat;
    if (!v || !seat || this.conn !== 'open') return;
    if (kind !== 'rematch') this.view = { ...v, [kind]: v[kind] === seat ? null : seat };
    else if (!v.rematch[otherSeat(seat)]) this.view = { ...v, rematch: { ...v.rematch, [seat]: true } };
    this.send({ t: kind });
    this.render();
  }

  /** 把这个房间的链接再发给朋友：手机弹系统分享，别的复制 */
  private callFriend(): void {
    const url = this.shareUrl;
    const v = this.view;
    const seat = this.mySeat;
    // 下完了的：顺便记下想再来一局，他一进来就看到
    if (v?.status === 'ended' && seat && !v.rematch[seat]) this.request('rematch');
    const said = (how: 'copied' | 'sent') => {
      this.called = how;
      this.render();
    };
    if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) return void navigator.share({ title: t('siteName'), text: t('shareText'), url }).then(() => said('sent'), () => undefined);
    void copyText(url).then(() => said('copied'));
  }

  private get mySeat(): Seat | null {
    const you = this.view?.you;
    return you === 'black' || you === 'white' ? you : null;
  }

  private resend(): void {
    const m = this.sent;
    const v = this.view;
    if (!this.dropped || !m || !v) return;
    this.dropped = false;
    if (v.game !== m.game || v.moves.length !== m.n) return;
    if (m.idx === PASS) this.pass();
    else this.play(m.idx);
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
    // 开局摆子时一方会连着摆几颗，轮到谁由服务器说；平时落完就轮到对方
    this.view = { ...v, moves: [...v.moves, idx], actor: v.opening ? v.actor : otherSeat(v.actor!) };
    this.render();
    this.sent = { idx, n: v.moves.length, game: v.game };
    this.send({ t: 'move', idx, n: v.moves.length });
  }

  private pass(): void {
    const v = this.view;
    if (!v || !this.canMove()) return;
    this.pendingMove = true;
    this.sent = { idx: PASS, n: v.moves.length, game: v.game };
    this.send({ t: 'move', idx: PASS, n: v.moves.length });
    this.render();
  }

  /** 数子时下面那张卡片：现在的比数、谁同意了、两个按钮 */
  private scoringNotice(v: RoomView, seat: Seat): Notice {
    const sc = v.scoring!;
    const c = countArea(this.goTl!.last.board, this.boardSize, sc.dead, KOMI);
    const lead = c.margin > 0 ? t('goBlackAhead', { n: marginText(c.margin) }) : c.margin < 0 ? t('goWhiteAhead', { n: marginText(-c.margin) }) : t('draw');
    const line = `${t('goAreaLine', { b: c.black, w: c.white, k: KOMI })} · ${lead}`;
    const resume: ActionDef = { id: 'resume', label: t('goResume'), onClick: () => this.send({ t: 'resume' }) };
    if (!sc.rev) {
      const p = this.loading;
      return { text: `${p === null ? t('goJudging') : t('kataLoading', { p: Math.round(p * 100) })}`, actions: [resume] };
    }
    const s = sc.left === null ? 0 : Math.max(0, Math.ceil((sc.left - (Date.now() - this.receivedAt)) / 1000));
    if (sc.agreed[seat]) return { text: `${line}。${t('goAgreedMe', { s })}`, actions: [resume] };
    return {
      text: `${sc.agreed[otherSeat(seat)] ? t('goAgreedThem', { s }) : t(this.judgeFailed && !sc.dead.length ? 'goJudgeFailed' : 'goPickHelp')} ${line}`,
      actions: [{ id: 'confirm-score', label: t('goConfirmScore'), primary: true, onClick: () => this.send({ t: 'agree', rev: sc.rev }) }, resume],
    };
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

  private get calledKey(): Key {
    return this.called === 'sent' ? 'friendSent' : 'friendCopied';
  }

  private callAction(): ActionDef {
    return { id: 'call-friend', label: t(this.called ? 'callAgain' : 'callFriend'), primary: true, icon: 'share', onClick: () => this.callFriend() };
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
      case 'score': {
        const c = countArea(this.goTl!.last.board, this.boardSize, v.dead ?? [], KOMI);
        sub = t('goAreaLine', { b: c.black, w: c.white, k: KOMI });
        if (r.margin) text += ` ${marginText(r.margin)}`;
        break;
      }
      default:
        sub = t('boardFull');
    }
    if (v.cfg.go && !isFull(v.cfg.go) && this.goTl) {
      const cap = this.goTl.last.captures;
      sub += ` · ${t('blackStones')} ${cap[BLACK]} : ${cap[WHITE]} ${t('whiteStones')}`;
    }
    sub += ` · ${t('movesCount', { n: moves })}`;
    if (seat) {
      const t0 = this.gameStart.get(v.game);
      if (t0 && this.saved.has(v.game)) sub += ` · ${t('timeUsed', { t: durationText((this.gameEnd.get(v.game) ?? Date.now()) - t0) })}`;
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
    const full = !!go && isFull(go);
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
      // 吃子：右边的位置给了"已吃几子"，轮到谁、等朋友进来就写在名字下面
      const tallied = !!go && !full && !!tl && !c;
      if (tallied && status) sub = status;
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
          tallied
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
          ? { lost: !v, text: t('roomError'), error: t('errBrushNet'), actions: [{ id: 'retry', label: t('retry'), primary: true, onClick: () => location.reload() }, { id: 'home', label: t('home'), onClick: () => this.nav(this.homePath) }] }
          : { text: t('reconnecting') };
    else if (gone)
      notice = {
        lost: true,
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
            ? { text: t(v.online[opp] ? 'undoRequested' : 'askedAway'), actions: [{ id: 'undo-back', label: t('takeBack'), onClick: () => this.request('undo') }] }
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
            ? { text: t(v.online[opp] ? 'drawOffered' : 'askedAway'), actions: [{ id: 'draw-back', label: t('takeBack'), onClick: () => this.request('draw') }] }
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
      } else if (v.scoring) {
        notice = this.scoringNotice(v, seat);
      } else if (awayMs !== undefined) {
        const left = Math.max(0, Math.ceil((awayMs - (Date.now() - this.receivedAt)) / 1000));
        notice = { text: t('awayCountdown', { s: left }) };
      } else if (v.seated[opp] && !v.online[opp]) {
        notice = this.isMatch ? { text: t('opponentOffline') } : { text: t(this.called ? this.calledKey : 'opponentOffline'), actions: [this.callAction()] };
      } else if (full && v.actor === seat && moves[moves.length - 1] === PASS) {
        notice = { text: t('goOtherPassed') };
      }
    } else if (v && seat && v.status === 'ended' && v.result?.reason !== 'aborted') {
      if (!v.online[otherSeat(seat)]) notice = { text: t(this.isMatch ? 'matchLeft' : this.called ? this.calledKey : 'friendLeft') };
      else if (!v.rematch[seat] && v.rematch[otherSeat(seat)]) notice = { text: t('rematchAsked') };
    }
    if (v && v.spectators > 0 && !notice && !choices) notice = { text: t('spectators', { n: v.spectators }) };

    const r = v?.result ?? null;
    const rt = v && r ? this.resultTexts(v, seat) : null;

    // 断线时发不出去的按钮都灰着，不让人白点
    const offline = this.conn !== 'open';
    const actions: ActionDef[] = [];
    const resign: ActionDef = {
      id: 'resign',
      label: t('resign'),
      icon: 'resign',
      disabled: offline,
      onClick: () => this.screen.ask(t('confirmResign'), t('resign'), () => this.send({ t: 'resign' })),
    };
    if (seat && v?.scoring) actions.push(resign);
    else if (seat && playing && v) {
      // 计等级分的局不能悔棋（找真人下那一页写明了）
      if (!v.cfg.rated) {
        actions.push({
          id: 'undo',
          label: t('requestUndo'),
          icon: 'undo',
          onClick: () => this.request('undo'),
          disabled: offline || !!v.undo || !!v.opening || !moves.some((_, i) => i >= (v.openEnd ?? 0) && colorOfMove(i) === seatColor(seat)),
        });
      }
      if (full) actions.push({ id: 'pass', label: t('goPass'), icon: 'pass', onClick: () => this.pass(), disabled: !this.canMove() });
      else if (go) actions.push({ id: 'libs', label: t('seeLibs'), icon: 'libs', pressed: this.libs, onClick: () => ((this.libs = !this.libs), this.render()) });
      actions.push(
        {
          id: 'draw',
          label: t('offerDraw'),
          icon: 'draw',
          onClick: () => this.screen.ask(t('drawConfirm'), t('offerDraw'), () => this.request('draw')),
          disabled: offline || !!v.draw || !!v.opening,
        },
        resign,
      );
    }
    const endActions: ActionDef[] = [];
    const aborted = r?.reason === 'aborted';
    // 最该点的那一笔，写的就是现在的情形：再来一局、等对方同意、同意、叫朋友回来
    if (seat && v && !aborted) {
      const opp = otherSeat(seat);
      if (v.online[opp]) {
        const label = t(v.rematch[seat] ? 'rematchWait' : v.rematch[opp] ? 'rematchYes' : 'rematch');
        endActions.push({ id: 'rematch', label, primary: true, disabled: v.rematch[seat] || offline, onClick: () => this.request('rematch') });
      } else if (!this.isMatch) endActions.push({ ...this.callAction(), primary: true, disabled: offline });
    }
    if (seat && v && this.saved.has(v.game)) {
      const fin = finishedGameActions(`${this.roomId}-${v.game}`, () => this.el, this.nav);
      if (!go || full) endActions.push({ ...fin.analysis, primary: endActions.length === 0 });
      endActions.push(fin.share);
    } else if (!aborted) {
      endActions.push({ id: 'review', label: t('review'), primary: endActions.length === 0, onClick: () => this.screen.showMove(0) });
    }
    if (v?.cfg.kind === 'match') {
      const tc = v.cfg.tc ?? 'none';
      const left = !!seat && !aborted && !v.online[otherSeat(seat)];
      if (left) for (const a of endActions) a.primary = false;
      endActions.push({ id: 'match-again', label: t('quickMatch'), primary: left || endActions.length === 0, onClick: () => this.nav(`/match?tc=${encodeURIComponent(tc)}`) });
    }
    endActions.push({ id: 'home', label: t('home'), onClick: () => this.nav(this.homePath) });

    const waiting = !!v && !!seat && !v.seated[otherSeat(seat)];
    const kind = this.isMatch ? 'match' : (v?.cfg.kind ?? 'friend');
    let title = kind === 'match' ? t('quickMatch') : go ? goGameTitle(go.size, go.target) : t('playFriend');
    if (v && v.game > 1) title += ` · ${t('gameN', { n: v.game })}`;
    const score = v && (v.game > 1 || v.score.black || v.score.white) ? `${v.score[bottomSeat]} : ${v.score[topSeat]}` : undefined;
    const rule = v?.cfg.rule ?? this.setup.rule ?? 'free';

    const tc = v ? v.cfg.tc : (this.setup.tc ?? null);

    const vm: GameViewModel = {
      title,
      subtitle: gone ? undefined : go ? (full && tc ? t('goTimed', { tc: tcWords(tc) }) : goWinText(go.target)) : cfgText(rule, tc),
      docTitle: `${this.call ? `【${this.call}】` : ''}${title} · ${t('siteName')}`,
      startTip: go ? t(full ? 'goFullTip' : 'goTip') : undefined,
      positionAt: tl
        ? (n) => {
            const p = tl.position(n, this.libs);
            const dead = n === moves.length ? (v?.scoring?.dead ?? v?.dead) : null;
            return dead ? { ...p, dead, territory: countArea(tl.last.board, this.boardSize, dead, KOMI).owner } : p;
          }
        : undefined,
      onPick: seat && v?.scoring && this.conn === 'open' ? (idx) => this.send({ t: 'mark', idx }) : null,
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
    this.pulse?.stop();
    clearInterval(this.tickTimer);
    for (const [target, ev] of this.backEvents) target.removeEventListener(ev, this.onBack);
    this.kata?.dispose();
    for (const b of Object.values(this.bubbles)) if (b) clearTimeout(b.timer);
    this.ws?.close();
    this.ws = null;
    this.screen.dispose();
  }
}
