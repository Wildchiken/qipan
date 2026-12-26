// 联机房间的全部规则：座位、落子、Swap2 开局、计时、悔棋、求和、认输、再来一局、掉线判负。
// 这里只有纯函数，不碰网络和存储：服务器（Durable Object）调用它，单元测试也直接测它。
// 所有时间都由调用方传入 now（毫秒）。

import { BLACK, colorOfMove, legalFor, replay, type GameResult } from '../game/rules.ts';
import { KOMI, PASS, bothPassed, captureResult, countArea, groupAt, isFull, isGoCfg, isLegal, replayGo, scoreResult, toggleDead, type GoState } from '../go/rules.ts';
import {
  isTimeControl,
  tcMs,
  type ClientMsg,
  type OpeningStage,
  type RoomCfg,
  type RoomView,
  type Scoring,
  type Seat,
} from './protocol.ts';

import { otherSeat, seatColor } from './seats.ts';

export interface RatingInfo {
  r: number;
  n: number;
  /** 最近一盘的变化 */
  d?: number;
}

export interface RoomState {
  v: 2;
  cfg: RoomCfg;
  seats: Record<Seat, string | null>;
  /** 匹配局：只有这两个玩家能坐下 */
  reserved: string[] | null;
  /** 匹配局：进过房间的玩家（两个都进来才开始） */
  joined: string[];
  moves: number[];
  status: 'waiting' | 'playing' | 'ended';
  result: GameResult | null;
  /** 完整围棋：双方都停了一手，正在点死子 */
  scoring: Scoring | null;
  /** 完整围棋：数子时确认的死子 */
  dead: number[] | null;
  undo: Seat | null;
  draw: Seat | null;
  rematch: Record<Seat, boolean>;
  game: number;
  createdAt: number;
  updatedAt: number;
  /** 玩家编号 → 昵称 */
  names: Record<string, string>;
  /** Swap2：opener 是摆开局三子的人 */
  opening: { stage: OpeningStage; opener: string } | null;
  /** 开局阶段结束时已有几手（悔棋不能退进开局） */
  openEnd: number;
  /** 计时：每人剩余毫秒（按人记，因为 Swap2 和再来一局会换座位）；actor 从 since 起在走时间 */
  clock: { left: Record<string, number>; actor: string | null; since: number } | null;
  /** 玩家编号 → 赢了几盘 */
  score: Record<string, number>;
  /** 玩家编号 → 掉线的时间 */
  away: Record<string, number>;
  /** 匹配局的等级分 */
  ratings: Record<string, RatingInfo>;
  /** 已经把第几盘的结果报给等级分 */
  reported: number;
  /** 上一盘是谁摆的开局（职业规则下再来一局要换人） */
  lastOpener: string | null;
  /** 约朋友：建房的人（他的座位不会让给别人）；老房间没有记，不让座 */
  host: string | null;
  /** 动过手的玩家（落子、选色等）：动过手的座位不让给别人 */
  acted: string[];
}

/** 计时局、匹配局里掉线多久判负 */
export const ABANDON_MS = 60_000;
/** 数子时一方同意了，另一方多久不回应就照现在的数 */
export const SCORE_WAIT_MS = 3 * 60_000;
/** 匹配成功后多久没进房间就取消这盘 */
export const JOIN_MS = 30_000;

export const FREE_CFG: RoomCfg = { tc: null, rule: 'free', rated: false, kind: 'friend' };

export function freshRoom(now: number, cfg: RoomCfg = FREE_CFG): RoomState {
  return {
    v: 2,
    cfg: { ...cfg },
    seats: { black: null, white: null },
    reserved: null,
    joined: [],
    moves: [],
    status: 'waiting',
    result: null,
    scoring: null,
    dead: null,
    undo: null,
    draw: null,
    rematch: { black: false, white: false },
    game: 1,
    createdAt: now,
    updatedAt: now,
    names: {},
    opening: null,
    openEnd: 0,
    clock: null,
    score: {},
    away: {},
    ratings: {},
    reported: 0,
    lastOpener: null,
    host: null,
    acted: [],
  };
}

/** 读出存储里的房间（老版本房间补上新字段） */
export function loadRoom(raw: unknown, now: number): RoomState {
  if (!raw || typeof raw !== 'object') return freshRoom(now);
  const old = raw as Partial<RoomState> & { v?: number };
  const base = freshRoom(now);
  return {
    ...base,
    ...old,
    v: 2,
    cfg: old.cfg ?? base.cfg,
    names: old.names ?? {},
    joined: old.joined ?? [],
    score: old.score ?? {},
    away: old.away ?? {},
    ratings: old.ratings ?? {},
    draw: old.draw ?? null,
    scoring: old.scoring ?? null,
    dead: old.dead ?? null,
    opening: old.opening ?? null,
    openEnd: old.openEnd ?? 0,
    clock: old.clock ?? null,
    reserved: old.reserved ?? null,
    reported: old.reported ?? 0,
    lastOpener: old.lastOpener ?? null,
    host: old.host ?? null,
    acted: old.acted ?? [],
    createdAt: old.createdAt ?? old.updatedAt ?? now,
  };
}

export function seatOf(s: RoomState, pid: string): Seat | null {
  if (s.seats.black === pid) return 'black';
  if (s.seats.white === pid) return 'white';
  return null;
}

/** 现在该谁动：开局阶段按 Swap2，之后按黑白轮流 */
export function actorPid(s: RoomState): string | null {
  if (s.status !== 'playing' || s.scoring) return null;
  const o = s.opening;
  if (o) {
    const other = s.seats.black === o.opener ? s.seats.white : s.seats.black;
    return o.stage === 'place3' || o.stage === 'choose2' ? o.opener : other;
  }
  return s.seats[colorOfMove(s.moves.length) === BLACK ? 'black' : 'white'];
}

/** 计时局：actor 还剩多少毫秒 */
function leftNow(s: RoomState, pid: string, now: number): number {
  const c = s.clock;
  if (!c) return Infinity;
  const left = c.left[pid] ?? 0;
  return c.actor === pid ? left - (now - c.since) : left;
}

/** 一盘开始：开局阶段、时钟 */
function startGame(s: RoomState, now: number): void {
  s.status = 'playing';
  s.moves = [];
  s.result = null;
  s.scoring = null;
  s.dead = null;
  s.undo = null;
  s.draw = null;
  s.rematch = { black: false, white: false };
  s.away = {};
  s.opening = s.cfg.rule === 'renju' && s.seats.black ? { stage: 'place3', opener: s.seats.black } : null;
  if (s.opening) s.lastOpener = s.opening.opener;
  s.openEnd = 0;
  if (s.cfg.tc && s.seats.black && s.seats.white) {
    const [base] = tcMs(s.cfg.tc);
    s.clock = { left: { [s.seats.black]: base, [s.seats.white]: base }, actor: null, since: now };
    s.clock.actor = actorPid(s);
  } else {
    s.clock = null;
  }
}

/** 动作完成后：给刚走完的人结算时间（加秒），轮到下一个人开始走 */
function passTurn(s: RoomState, mover: string, now: number, inc: boolean): void {
  const c = s.clock;
  if (!c || !s.cfg.tc) return;
  if (c.actor === mover) {
    c.left[mover] = Math.max(0, (c.left[mover] ?? 0) - (now - c.since));
    if (inc) c.left[mover] += tcMs(s.cfg.tc)[1];
  }
  c.actor = actorPid(s);
  c.since = now;
}

/** 有人提了悔棋：等对方答应的这段时间两边都不走表。收回、答复以后用 passTurn 接着走 */
function holdClock(s: RoomState, now: number): void {
  const c = s.clock;
  if (!c?.actor) return;
  c.left[c.actor] = Math.max(0, (c.left[c.actor] ?? 0) - (now - c.since));
  c.actor = null;
  c.since = now;
}

/** 一盘结束 */
export function endGame(s: RoomState, result: GameResult, now: number): void {
  const c = s.clock;
  if (c?.actor) {
    c.left[c.actor] = Math.max(0, (c.left[c.actor] ?? 0) - (now - c.since));
    c.actor = null;
    c.since = now;
  }
  s.result = result;
  s.status = 'ended';
  s.scoring = null;
  s.undo = null;
  s.draw = null;
  s.opening = null;
  s.away = {};
  s.rematch = { black: false, white: false };
  if (result.winner && result.reason !== 'aborted') {
    const winner = s.seats[result.winner === BLACK ? 'black' : 'white'];
    if (winner) s.score[winner] = (s.score[winner] ?? 0) + 1;
  }
}

/** 换座位（Swap2 选色、再来一局） */
function swapSeats(s: RoomState): void {
  s.seats = { black: s.seats.white, white: s.seats.black };
}

/** 设置房间（只有空房间能设） */
export function configure(s: RoomState, cfg: Partial<RoomCfg>): void {
  if (s.seats.black || s.seats.white) return;
  if (cfg.tc === null || isTimeControl(cfg.tc)) s.cfg.tc = cfg.tc;
  if (cfg.rule === 'free' || cfg.rule === 'renju') s.cfg.rule = cfg.rule;
  // 围棋：没有禁手和 Swap2
  if (isGoCfg(cfg.go)) {
    s.cfg.go = { size: cfg.go.size, target: cfg.go.target };
    s.cfg.rule = 'free';
  }
}

/** 这一盘下完了没有（完整围棋要双方点完死子才算完） */
function boardResult(s: RoomState): GameResult | null {
  const go = s.cfg.go;
  if (go) return isFull(go) ? null : captureResult(replayGo(s.moves, go.size), go.target);
  return replay(s.moves, undefined, s.cfg.rule).result;
}

/** 死子改过：之前的同意都不算了 */
function setDead(s: RoomState, sc: Scoring, dead: Iterable<number>): void {
  s.scoring = { dead: [...dead].sort((a, b) => a - b), rev: sc.rev + 1, agreed: { black: false, white: false }, since: null };
}

/** 按现在点的死子数子，终局 */
function countUp(s: RoomState, sc: Scoring, now: number): void {
  const go = s.cfg.go!;
  s.dead = sc.dead;
  endGame(s, scoreResult(countArea(replayGo(s.moves, go.size).board, go.size, sc.dead, KOMI)), now);
}

/** 匹配大厅建房：两个座位已定，等双方进来 */
export function initMatch(
  s: RoomState,
  cfg: RoomCfg,
  black: { pid: string; name?: string; r: number; n: number },
  white: { pid: string; name?: string; r: number; n: number },
  now: number,
): void {
  Object.assign(s, freshRoom(now, cfg));
  s.seats = { black: black.pid, white: white.pid };
  s.reserved = [black.pid, white.pid];
  for (const p of [black, white]) {
    if (p.name) s.names[p.pid] = p.name;
    s.ratings[p.pid] = { r: p.r, n: p.n };
  }
}

/**
 * 约朋友的房间里可以让出来的座位：坐下的人一步没下就走了。
 * 常见的是先在微信里扫开、又换到 Safari 打开：系统看是两个人，前一个占着座位，真要下棋的人只能观战。
 */
export function openSeat(s: RoomState, online: ReadonlySet<string>): Seat | null {
  if (s.cfg.kind !== 'friend' || s.reserved || !s.host || s.status === 'waiting') return null;
  for (const seat of ['black', 'white'] as const) {
    const pid = s.seats[seat];
    if (pid && pid !== s.host && !s.acted.includes(pid) && !online.has(pid)) return seat;
  }
  return null;
}

/** 坐进让出来的座位。房主已经下了的棋照留；棋盘还空着、或者已经因为前一个人掉线结束了，就重新开始 */
export function takeSeat(s: RoomState, pid: string, online: ReadonlySet<string>, now: number): boolean {
  if (seatOf(s, pid)) return false;
  const seat = openSeat(s, online);
  if (!seat) return false;
  const old = s.seats[seat]!;
  s.seats[seat] = pid;
  delete s.names[old];
  delete s.away[old];
  if (s.status === 'ended') {
    s.game += 1;
    s.score = {};
    startGame(s, now);
  } else if (!s.moves.length) {
    startGame(s, now);
  } else {
    if (s.opening?.opener === old) s.opening.opener = pid;
    if (s.lastOpener === old) s.lastOpener = pid;
    s.undo = null;
    s.draw = null;
    // 前一个人空耗的时间不算在新来的人头上
    if (s.clock && s.cfg.tc) {
      delete s.clock.left[old];
      s.clock.left[pid] = tcMs(s.cfg.tc)[0];
      // 停着表等悔棋答复时换了人：悔棋作废，表接着走
      if (s.clock.actor === old || !s.clock.actor) {
        s.clock.actor = actorPid(s);
        s.clock.since = now;
      }
    }
  }
  return true;
}

/** 有人连进房间（hello）。返回状态有没有变。 */
export function join(
  s: RoomState,
  pid: string,
  opts: { want?: 'black' | 'white' | 'random'; name?: string | null; cfg?: Partial<RoomCfg>; match?: boolean; online?: ReadonlySet<string> },
  now: number,
  rand: () => number = Math.random,
): boolean {
  let changed = false;
  // 匹配房间已经清掉了：不要当成新的约朋友房间坐下
  if (opts.match && !s.reserved) return false;
  if (s.reserved) {
    if (s.reserved.includes(pid) && !s.joined.includes(pid)) {
      s.joined.push(pid);
      changed = true;
      if (s.status === 'waiting' && s.reserved.every((p) => s.joined.includes(p))) startGame(s, now);
    }
  } else if (!seatOf(s, pid)) {
    if (!s.seats.black && !s.seats.white) {
      // 第一个进来的人（创建链接的人）定房间设置、选颜色。职业规则下由谁摆开局随机定。
      if (opts.cfg) configure(s, opts.cfg);
      const pick = s.cfg.rule === 'renju' ? 'random' : opts.want;
      const want: Seat = pick === 'black' || pick === 'white' ? pick : rand() < 0.5 ? 'black' : 'white';
      s.seats[want] = pid;
      s.host = pid;
      changed = true;
    } else if (!s.seats.black || !s.seats.white) {
      s.seats[s.seats.black ? 'white' : 'black'] = pid;
      if (s.status === 'waiting') startGame(s, now);
      changed = true;
    } else if (opts.online && takeSeat(s, pid, opts.online, now)) {
      changed = true;
    }
  }
  if (opts.name && seatOf(s, pid) && s.names[pid] !== opts.name) {
    s.names[pid] = opts.name;
    changed = true;
  }
  return changed;
}

/** 根据在线情况记录掉线时间（只有计时局和匹配局会因掉线判负） */
export function setPresence(s: RoomState, online: ReadonlySet<string>, now: number): boolean {
  let changed = false;
  const strict = !!s.cfg.tc || s.cfg.rated;
  for (const seat of ['black', 'white'] as const) {
    const pid = s.seats[seat];
    if (!pid) continue;
    const off = strict && s.status === 'playing' && !online.has(pid);
    if (off && s.away[pid] === undefined) {
      s.away[pid] = now;
      changed = true;
    } else if (!off && s.away[pid] !== undefined) {
      delete s.away[pid];
      changed = true;
    }
  }
  return changed;
}

/** 到点检查：超时、掉线太久、匹配后没人进来。返回状态有没有变。 */
export function tick(s: RoomState, now: number): boolean {
  if (s.status === 'waiting' && s.reserved && now - s.createdAt >= JOIN_MS) {
    endGame(s, { winner: 0, reason: 'aborted' }, now);
    return true;
  }
  if (s.status !== 'playing') return false;
  const sc = s.scoring;
  if (sc?.since != null && now - sc.since >= SCORE_WAIT_MS) {
    countUp(s, sc, now);
    return true;
  }
  const actor = s.clock?.actor;
  if (actor && leftNow(s, actor, now) <= 0) {
    const seat = seatOf(s, actor);
    if (seat) {
      endGame(s, { winner: seatColor(otherSeat(seat)), reason: 'timeout' }, now);
      return true;
    }
  }
  let first: string | null = null;
  for (const [pid, at] of Object.entries(s.away)) {
    if (now - at >= ABANDON_MS && (first === null || at < s.away[first])) first = pid;
  }
  if (first) {
    const seat = seatOf(s, first);
    if (seat) {
      endGame(s, { winner: seatColor(otherSeat(seat)), reason: 'abandon' }, now);
      return true;
    }
  }
  return false;
}

/** 下一个需要检查的时间点（没有就返回 null） */
export function nextDeadline(s: RoomState): number | null {
  const times: number[] = [];
  if (s.status === 'waiting' && s.reserved) times.push(s.createdAt + JOIN_MS);
  if (s.status === 'playing') {
    const c = s.clock;
    if (s.scoring?.since != null) times.push(s.scoring.since + SCORE_WAIT_MS);
    if (c?.actor) times.push(c.since + (c.left[c.actor] ?? 0));
    for (const at of Object.values(s.away)) times.push(at + ABANDON_MS);
  }
  return times.length ? Math.min(...times) : null;
}

/** 能不能悔棋：计等级分的局不行，也不能退进 Swap2 开局 */
function undoAllowed(s: RoomState, seat: Seat): boolean {
  if (s.cfg.rated || s.opening || s.scoring) return false;
  const mine = seatColor(seat);
  for (let i = s.openEnd; i < s.moves.length; i++) if (colorOfMove(i) === mine) return true;
  return false;
}

/** 处理玩家的一条操作，返回状态有没有变。（say 由调用方转发，不改状态） */
export function apply(s: RoomState, pid: string, msg: ClientMsg, now: number): boolean {
  const ok = act(s, pid, msg, now);
  if (ok && !s.acted.includes(pid) && seatOf(s, pid)) s.acted.push(pid);
  return ok;
}

function act(s: RoomState, pid: string, msg: ClientMsg, now: number): boolean {
  const seat = seatOf(s, pid);
  if (!seat) return false;
  // 先看看是不是已经超时了
  if (tick(s, now)) return true;
  const actor = actorPid(s);
  switch (msg.t) {
    case 'move': {
      if (s.status !== 'playing' || actor !== pid) return false;
      if (msg.n !== s.moves.length) return false;
      const o = s.opening;
      if (o && o.stage !== 'place3' && o.stage !== 'place2') return false;
      const { go } = s.cfg;
      if (go) {
        const pass = msg.idx === PASS && isFull(go);
        if (!pass && (!Number.isInteger(msg.idx) || !isLegal(replayGo(s.moves, go.size), msg.idx))) return false;
      } else {
        const board = replay(s.moves, undefined, s.cfg.rule).board;
        const color = colorOfMove(s.moves.length);
        // 开局摆子不查禁手；之后黑棋按规则查
        if (!legalFor(board, msg.idx, color, o ? 'free' : s.cfg.rule)) return false;
      }
      s.moves.push(msg.idx);
      s.undo = null;
      s.draw = null;
      if (o?.stage === 'place3' && s.moves.length === 3) o.stage = 'choose';
      else if (o?.stage === 'place2' && s.moves.length === 5) o.stage = 'choose2';
      const result = boardResult(s);
      if (result) {
        endGame(s, result, now);
        return true;
      }
      if (go && isFull(go) && bothPassed(replayGo(s.moves, go.size))) s.scoring = { dead: [], rev: 0, agreed: { black: false, white: false }, since: null };
      passTurn(s, pid, now, true);
      return true;
    }
    case 'mark': {
      const board = scoringBoard(s);
      if (!board || !Number.isInteger(msg.idx) || !board.board[msg.idx]) return false;
      setDead(s, s.scoring!, toggleDead(board.board, board.size, new Set(s.scoring!.dead), msg.idx));
      return true;
    }
    case 'guess': {
      const board = scoringBoard(s);
      if (!board || s.scoring!.rev !== 0 || !Array.isArray(msg.dead)) return false;
      const dead = new Set<number>();
      for (const i of msg.dead) if (Number.isInteger(i) && board.board[i] && !dead.has(i)) for (const p of groupAt(board.board, board.size, i).stones) dead.add(p);
      setDead(s, s.scoring!, dead);
      return true;
    }
    case 'agree': {
      const sc = s.scoring;
      if (!sc || msg.rev !== sc.rev || sc.agreed[seat]) return false;
      sc.agreed[seat] = true;
      sc.since ??= now;
      if (sc.agreed.black && sc.agreed.white) countUp(s, sc, now);
      return true;
    }
    case 'resume': {
      if (!s.scoring) return false;
      // 两个停一手都退掉，从先停的那一方接着下
      s.moves = s.moves.slice(0, -2);
      s.scoring = null;
      passTurn(s, pid, now, false);
      return true;
    }
    case 'choose': {
      const o = s.opening;
      if (!o || actor !== pid) return false;
      if (o.stage === 'choose') {
        // 后手方：执黑（换座位）/ 执白（接着下第四手）/ 再放两子
        if (msg.pick === 'place2') o.stage = 'place2';
        else {
          if ((msg.pick === 'black') !== (seat === 'black')) swapSeats(s);
          s.opening = null;
          s.openEnd = s.moves.length;
        }
      } else if (o.stage === 'choose2') {
        if (msg.pick !== 'black' && msg.pick !== 'white') return false;
        if ((msg.pick === 'black') !== (seat === 'black')) swapSeats(s);
        s.opening = null;
        s.openEnd = s.moves.length;
      } else {
        return false;
      }
      passTurn(s, pid, now, true);
      return true;
    }
    case 'undo': {
      if (s.status === 'playing' && s.undo === seat) {
        s.undo = null;
        passTurn(s, pid, now, false);
        return true;
      }
      if (s.status !== 'playing' || s.undo || !undoAllowed(s, seat)) return false;
      s.undo = seat;
      holdClock(s, now);
      return true;
    }
    case 'undo-reply': {
      if (!s.undo || s.undo === seat || s.status !== 'playing') return false;
      if (msg.ok) {
        // 退到提出悔棋的人自己的上一手之前
        const requester = seatColor(s.undo);
        while (s.moves.length > s.openEnd) {
          const c = colorOfMove(s.moves.length - 1);
          s.moves.pop();
          if (c === requester) break;
        }
      }
      s.undo = null;
      passTurn(s, pid, now, false);
      return true;
    }
    case 'draw': {
      // 自己提的，对方还没回：再发一次就是收回
      if (s.status === 'playing' && s.draw === seat) {
        s.draw = null;
        return true;
      }
      if (s.status !== 'playing' || s.draw || s.opening || s.scoring) return false;
      s.draw = seat;
      return true;
    }
    case 'draw-reply': {
      if (!s.draw || s.draw === seat || s.status !== 'playing') return false;
      if (msg.ok) endGame(s, { winner: 0, reason: 'agreed' }, now);
      else s.draw = null;
      return true;
    }
    case 'resign': {
      if (s.status !== 'playing') return false;
      endGame(s, { winner: seatColor(otherSeat(seat)), reason: 'resign' }, now);
      return true;
    }
    case 'rematch': {
      if (s.status !== 'ended' || s.rematch[seat] || s.result?.reason === 'aborted') return false;
      s.rematch[seat] = true;
      if (s.rematch.black && s.rematch.white) {
        // 再来一局：自由规则交换先后手；职业规则换另一个人摆开局（摆开局的人先坐黑）
        if (s.cfg.rule === 'renju' && s.lastOpener) {
          const next = s.seats.black === s.lastOpener ? s.seats.white : s.seats.black;
          if (s.seats.black !== next) swapSeats(s);
        } else {
          swapSeats(s);
        }
        s.game += 1;
        startGame(s, now);
      }
      return true;
    }
    default:
      return false;
  }
}

/** 正在点死子时的棋盘；不在点死子就是 null */
const scoringBoard = (s: RoomState): GoState | null => (s.scoring && s.cfg.go ? replayGo(s.moves, s.cfg.go.size) : null);

/** 这盘要不要报等级分：匹配局、已结束、正常结束（不是取消）、还没报过 */
export function needsRating(s: RoomState): boolean {
  return s.cfg.rated && s.status === 'ended' && !!s.result && s.result.reason !== 'aborted' && s.reported < s.game;
}

/** 某个玩家看到的房间 */
export function viewFor(
  s: RoomState,
  pid: string,
  onlinePids: ReadonlySet<string>,
  spectators: number,
  now: number,
): RoomView {
  const pidOf = (seat: Seat) => s.seats[seat];
  const by = <T>(f: (p: string | null, seat: Seat) => T): Record<Seat, T> => ({
    black: f(pidOf('black'), 'black'),
    white: f(pidOf('white'), 'white'),
  });
  const actor = actorPid(s);
  const c = s.clock;
  const away: Partial<Record<Seat, number>> = {};
  for (const seat of ['black', 'white'] as const) {
    const p = pidOf(seat);
    if (p && s.away[p] !== undefined) away[seat] = Math.max(0, s.away[p] + ABANDON_MS - now);
  }
  return {
    t: 'state',
    you: seatOf(s, pid) ?? 'spectator',
    cfg: s.cfg,
    moves: s.moves,
    status: s.status,
    result: s.result,
    canSit: !seatOf(s, pid) && openSeat(s, onlinePids) !== null,
    seated: by((p) => !!p),
    online: by((p) => !!p && onlinePids.has(p)),
    spectators,
    actor: actor ? seatOf(s, actor) : null,
    opening: s.opening?.stage ?? null,
    openEnd: s.openEnd,
    scoring: s.scoring ? { dead: s.scoring.dead, rev: s.scoring.rev, agreed: s.scoring.agreed, left: s.scoring.since === null ? null : Math.max(0, s.scoring.since + SCORE_WAIT_MS - now) } : null,
    dead: s.dead,
    undo: s.undo,
    draw: s.draw,
    rematch: s.rematch,
    game: s.game,
    names: by((p) => (p && s.names[p]) || null),
    score: by((p) => (p && s.score[p]) || 0),
    clock: c ? { left: by((p) => (p ? Math.max(0, leftNow(s, p, now)) : 0)), running: c.actor ? seatOf(s, c.actor) : null } : null,
    away,
    ratings: s.cfg.rated ? by((p) => (p && s.ratings[p]) || null) : null,
  };
}
