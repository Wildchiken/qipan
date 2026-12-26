import { describe, expect, it } from 'vitest';
import { BLACK, WHITE, SIZE } from '../src/game/rules.ts';
import {
  ABANDON_MS,
  JOIN_MS,
  SCORE_WAIT_MS,
  actorPid,
  apply,
  freshRoom,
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
import { pickPairs, rate } from '../src/shared/rating.ts';

const at = (x: number, y: number) => y * SIZE + x;
const A = 'player-aaaa';
const B = 'player-bbbb';

/** 两个人进一个约朋友房间：A 先进（执黑或按规则随机），返回房间 */
function friendRoom(cfg: Partial<RoomState['cfg']> = {}, now = 0): RoomState {
  const s = freshRoom(now);
  join(s, A, { want: 'black', cfg }, now, () => 0.1);
  join(s, B, {}, now);
  return s;
}

/** 当前该下的人下一手 */
function play(s: RoomState, idx: number, now = 0): boolean {
  const p = actorPid(s);
  if (!p) return false;
  return apply(s, p, { t: 'move', idx, n: s.moves.length }, now);
}

describe('房间：自由规则', () => {
  it('两人进来开始，连五结束并记比分，再来一局换先后手', () => {
    const s = friendRoom();
    expect(s.status).toBe('playing');
    expect(seatOf(s, A)).toBe('black');
    // 黑在第 7 行连五，白在第 8 行陪着
    for (let i = 0; i < 4; i++) {
      expect(play(s, at(3 + i, 7))).toBe(true);
      expect(play(s, at(3 + i, 8))).toBe(true);
    }
    expect(play(s, at(7, 7))).toBe(true);
    expect(s.status).toBe('ended');
    expect(s.result?.winner).toBe(BLACK);
    expect(s.score[A]).toBe(1);
    apply(s, A, { t: 'rematch' }, 0);
    apply(s, B, { t: 'rematch' }, 0);
    expect(s.status).toBe('playing');
    expect(seatOf(s, B)).toBe('black');
    expect(s.game).toBe(2);
    const v = viewFor(s, A, new Set([A, B]), 0, 0);
    expect(v.score).toEqual({ black: 0, white: 1 });
  });

  it('不是自己的回合不能下；朋友局能悔棋，计等级分的局不能', () => {
    const s = friendRoom();
    expect(apply(s, B, { t: 'move', idx: at(7, 7), n: 0 }, 0)).toBe(false);
    play(s, at(7, 7));
    expect(apply(s, A, { t: 'undo' }, 0)).toBe(true);
    expect(apply(s, B, { t: 'undo-reply', ok: true }, 0)).toBe(true);
    expect(s.moves).toEqual([]);

    const rated = friendRoom();
    rated.cfg.rated = true;
    play(rated, at(7, 7));
    expect(apply(rated, A, { t: 'undo' }, 0)).toBe(false);
  });

  it('计时的朋友局：提了悔棋就停表，答复或收回以后接着走', () => {
    const left = (s: RoomState, p: string, now: number) => viewFor(s, A, new Set([A, B]), 0, now).clock!.left[seatOf(s, p)!];
    const s = friendRoom({ tc: '3+2' });
    play(s, at(7, 7), 1000);
    const b0 = left(s, B, 1000);
    // 轮到 B，过了 5 秒 A 才提：这 5 秒算 B 的，之后等多久都不算
    expect(apply(s, A, { t: 'undo' }, 6000)).toBe(true);
    expect(left(s, B, 60_000)).toBe(b0 - 5000);
    expect(viewFor(s, A, new Set([A, B]), 0, 60_000).clock!.running).toBeNull();
    // 收回：接着走 B 的表
    expect(apply(s, A, { t: 'undo' }, 60_000)).toBe(true);
    expect(left(s, B, 61_000)).toBe(b0 - 6000);
    // 再提、同意：退回去，走 A 的表
    apply(s, A, { t: 'undo' }, 61_000);
    const a0 = left(s, A, 61_000);
    expect(apply(s, B, { t: 'undo-reply', ok: true }, 90_000)).toBe(true);
    expect(s.moves).toEqual([]);
    expect(left(s, A, 92_000)).toBe(a0 - 2000);
    expect(left(s, B, 92_000)).toBe(b0 - 6000);
  });

  it('悔棋、求和提了以后，对方没回之前可以收回', () => {
    const s = friendRoom();
    play(s, at(7, 7));
    for (const t of ['undo', 'draw'] as const) {
      expect(apply(s, A, { t }, 0)).toBe(true);
      expect(s[t]).toBe('black');
      expect(apply(s, A, { t }, 0)).toBe(true);
      expect(s[t]).toBeNull();
    }
    expect(s.moves).toHaveLength(1);
  });

  it('求和：对方同意就和棋，不记比分', () => {
    const s = friendRoom();
    play(s, at(7, 7));
    expect(apply(s, B, { t: 'draw' }, 0)).toBe(true);
    expect(apply(s, B, { t: 'draw-reply', ok: true }, 0)).toBe(false); // 不能自己答应
    expect(apply(s, A, { t: 'draw-reply', ok: true }, 0)).toBe(true);
    expect(s.result).toEqual({ winner: 0, reason: 'agreed' });
    expect(s.score).toEqual({});
  });
});

describe('房间：职业规则 Swap2', () => {
  const opening = [at(7, 7), at(8, 6), at(8, 8)];

  it('摆三子后，后手方选执白：接着下第四手', () => {
    const s = friendRoom({ rule: 'renju' });
    const opener = actorPid(s)!;
    const other = opener === A ? B : A;
    expect(s.opening?.stage).toBe('place3');
    opening.forEach((m) => expect(play(s, m)).toBe(true));
    expect(s.opening?.stage).toBe('choose');
    expect(actorPid(s)).toBe(other);
    // 选择阶段不能落子
    expect(apply(s, other, { t: 'move', idx: at(1, 1), n: 3 }, 0)).toBe(false);
    expect(apply(s, other, { t: 'choose', pick: 'white' }, 0)).toBe(true);
    expect(s.opening).toBeNull();
    expect(seatOf(s, other)).toBe('white');
    expect(actorPid(s)).toBe(other);
  });

  it('后手方选执黑：换座位，摆子的人下第四手', () => {
    const s = friendRoom({ rule: 'renju' });
    const opener = actorPid(s)!;
    const other = opener === A ? B : A;
    opening.forEach((m) => play(s, m));
    apply(s, other, { t: 'choose', pick: 'black' }, 0);
    expect(seatOf(s, other)).toBe('black');
    expect(seatOf(s, opener)).toBe('white');
    expect(actorPid(s)).toBe(opener);
  });

  it('再放两子，然后摆三子的人选颜色', () => {
    const s = friendRoom({ rule: 'renju' });
    const opener = actorPid(s)!;
    const other = opener === A ? B : A;
    opening.forEach((m) => play(s, m));
    apply(s, other, { t: 'choose', pick: 'place2' }, 0);
    expect(actorPid(s)).toBe(other);
    play(s, at(6, 6));
    play(s, at(9, 9));
    expect(s.opening?.stage).toBe('choose2');
    expect(actorPid(s)).toBe(opener);
    expect(apply(s, opener, { t: 'choose', pick: 'place2' }, 0)).toBe(false);
    apply(s, opener, { t: 'choose', pick: 'white' }, 0);
    expect(seatOf(s, opener)).toBe('white');
    expect(s.moves.length).toBe(5);
    expect(actorPid(s)).toBe(opener); // 第六手是白棋
  });

  it('再来一局换另一个人摆开局（不管上一盘谁执黑）', () => {
    const s = friendRoom({ rule: 'renju' });
    const opener = actorPid(s)!;
    const other = opener === A ? B : A;
    opening.forEach((m) => play(s, m));
    apply(s, other, { t: 'choose', pick: 'black' }, 0); // 换座位：摆子的人执白
    apply(s, opener, { t: 'resign' }, 0);
    apply(s, A, { t: 'rematch' }, 0);
    apply(s, B, { t: 'rematch' }, 0);
    expect(s.opening?.stage).toBe('place3');
    expect(actorPid(s)).toBe(other);
    expect(seatOf(s, other)).toBe('black');
  });

  it('开局之后黑棋不能下禁手', () => {
    const s = friendRoom({ rule: 'renju' });
    const other = actorPid(s) === A ? B : A;
    // 开局：黑 (6,7)，白 (0,0)，黑 (8,5)
    [at(6, 7), at(0, 0), at(8, 5)].forEach((m) => play(s, m));
    apply(s, other, { t: 'choose', pick: 'white' }, 0);
    play(s, at(0, 2)); // 白
    play(s, at(7, 7)); // 黑
    play(s, at(0, 4)); // 白
    play(s, at(8, 6)); // 黑：现在 (8,7) 是三三
    play(s, at(0, 6)); // 白
    expect(play(s, at(8, 7))).toBe(false);
    expect(play(s, at(10, 10))).toBe(true);
  });
});

describe('房间：计时和掉线', () => {
  it('走时间、每步加秒、超时判负', () => {
    const s = friendRoom({ tc: '3+2' }, 0);
    expect(s.clock?.left[A]).toBe(180_000);
    play(s, at(7, 7), 10_000); // 黑用了 10 秒，加 2 秒
    expect(s.clock?.left[A]).toBe(172_000);
    expect(nextDeadline(s)).toBe(10_000 + 180_000);
    const v = viewFor(s, A, new Set([A, B]), 0, 40_000);
    expect(v.clock?.left.white).toBe(150_000);
    expect(v.clock?.running).toBe('white');
    expect(tick(s, 189_000)).toBe(false);
    expect(tick(s, 190_001)).toBe(true);
    expect(s.result).toEqual({ winner: BLACK, reason: 'timeout' });
  });

  it('计时局掉线一分钟判负，回来就不算', () => {
    const s = friendRoom({ tc: '5+5' }, 0);
    expect(setPresence(s, new Set([A]), 1000)).toBe(true);
    expect(s.away[B]).toBe(1000);
    setPresence(s, new Set([A, B]), 20_000);
    expect(s.away[B]).toBeUndefined();
    setPresence(s, new Set([A]), 30_000);
    expect(tick(s, 30_000 + ABANDON_MS - 1)).toBe(false);
    expect(tick(s, 30_000 + ABANDON_MS)).toBe(true);
    expect(s.result).toEqual({ winner: BLACK, reason: 'abandon' });
  });

  it('不计时的朋友局掉线不判负', () => {
    const s = friendRoom();
    expect(setPresence(s, new Set([A]), 0)).toBe(false);
    expect(tick(s, 10 * ABANDON_MS)).toBe(false);
  });
});

describe('房间：快速匹配', () => {
  const cfg = { tc: '3+2' as const, rule: 'renju' as const, rated: true, kind: 'match' as const };

  it('座位预先定好，两人都进来才开始；别人只能观战', () => {
    const s = freshRoom(0);
    initMatch(s, cfg, { pid: A, r: 1500, n: 0 }, { pid: B, r: 1520, n: 3 }, 0);
    expect(join(s, 'stranger-1', {}, 0)).toBe(false);
    join(s, A, {}, 1000);
    expect(s.status).toBe('waiting');
    join(s, B, {}, 2000);
    expect(s.status).toBe('playing');
    expect(s.opening?.stage).toBe('place3');
    expect(viewFor(s, A, new Set([A, B]), 0, 2000).ratings?.white).toEqual({ r: 1520, n: 3 });
    apply(s, A, { t: 'resign' }, 3000);
    expect(needsRating(s)).toBe(true);
  });

  it('有人 30 秒没进来就取消，不计分', () => {
    const s = freshRoom(0);
    initMatch(s, cfg, { pid: A, r: 1500, n: 0 }, { pid: B, r: 1500, n: 0 }, 0);
    join(s, A, {}, 0);
    expect(nextDeadline(s)).toBe(JOIN_MS);
    expect(tick(s, JOIN_MS)).toBe(true);
    expect(s.result?.reason).toBe('aborted');
    expect(needsRating(s)).toBe(false);
    expect(apply(s, A, { t: 'rematch' }, JOIN_MS)).toBe(false);
  });

  it('老版本房间能读出来', () => {
    const s = loadRoom({ v: 1, seats: { black: A, white: B }, moves: [1], status: 'playing', result: null, undo: null, rematch: { black: false, white: false }, game: 1, updatedAt: 5 }, 10);
    expect(s.cfg.rule).toBe('free');
    expect(actorPid(s)).toBe(B);
    expect(seatOf(s, B)).toBe('white');
    expect(WHITE).toBe(2);
  });
});

describe('等级分和配对', () => {
  it('同分对局赢家加分，输家减同样多', () => {
    const [a, b] = rate({ r: 1500, n: 20 }, { r: 1500, n: 20 }, 1);
    expect(a.r - 1500).toBe(16);
    expect(b.r - 1500).toBe(-16);
    expect(a.n).toBe(21);
  });

  it('同时限、分差不大的先配；分差太大要等久一点', () => {
    const now = 100_000;
    const seekers = [
      { id: 1, pid: 'a', tc: '5+5' as const, r: 1500, since: now },
      { id: 2, pid: 'b', tc: '3+2' as const, r: 1500, since: now },
      { id: 3, pid: 'c', tc: '5+5' as const, r: 1560, since: now },
      { id: 4, pid: 'd', tc: '3+2' as const, r: 1900, since: now },
    ];
    const pairs = pickPairs(seekers, now);
    expect(pairs.map(([x, y]) => [x.pid, y.pid])).toEqual([['a', 'c']]);
    const later = pickPairs(seekers, now + 20_000);
    expect(later.length).toBe(2);
  });
});

describe('吃子围棋房间', () => {
  const G = (x: number, y: number) => y * 9 + x;

  it('按围棋规则落子，先吃够目标的赢，再来一局换先后', () => {
    const s = friendRoom({ go: { size: 9, target: 1 }, rule: 'renju' });
    expect(s.cfg.go).toEqual({ size: 9, target: 1 });
    expect(s.cfg.rule).toBe('free');
    expect(s.opening).toBeNull();
    // 白 (4,3) 被黑四面围住
    for (const m of [G(4, 4), G(4, 3), G(3, 3), G(8, 8), G(5, 3), G(0, 8)]) expect(play(s, m)).toBe(true);
    // 9 路棋盘外的点不能下
    expect(play(s, 81)).toBe(false);
    expect(play(s, G(4, 2))).toBe(true);
    expect(s.status).toBe('ended');
    expect(s.result).toEqual({ winner: BLACK, reason: 'capture' });
    const v = viewFor(s, A, new Set([A, B]), 0, 0);
    expect(v.cfg.go).toEqual({ size: 9, target: 1 });
    apply(s, A, { t: 'rematch' }, 0);
    apply(s, B, { t: 'rematch' }, 0);
    expect(s.status).toBe('playing');
    expect(s.seats.black).toBe(B);
  });

  it('不能自杀，打劫不能马上提回', () => {
    const s = friendRoom({ go: { size: 9, target: 5 } });
    // 白占 B9、A8，黑再下 A9 是自杀
    for (const m of [G(8, 8), G(1, 0), G(7, 7), G(0, 1)]) expect(play(s, m)).toBe(true);
    expect(play(s, G(0, 0))).toBe(false);

    const k = friendRoom({ go: { size: 9, target: 5 } });
    // . B W .
    // B W . W
    // . B W .
    for (const m of [G(1, 0), G(2, 0), G(0, 1), G(1, 1), G(1, 2), G(3, 1), G(8, 8), G(2, 2)]) expect(play(k, m)).toBe(true);
    expect(play(k, G(2, 1))).toBe(true); // 黑提一子
    expect(play(k, G(1, 1))).toBe(false); // 白不能马上提回
    expect(play(k, G(6, 6))).toBe(true);
    expect(play(k, G(7, 6))).toBe(true);
    expect(play(k, G(1, 1))).toBe(true); // 隔一手可以
  });
});

describe('匹配房间失效', () => {
  it('匹配房间清掉以后再打开，不会变成约朋友的房间', () => {
    const s = freshRoom(0);
    expect(join(s, A, { match: true, name: '甲' }, 0)).toBe(false);
    expect(s.seats).toEqual({ black: null, white: null });
    expect(viewFor(s, A, new Set([A]), 0, 0).you).toBe('spectator');
    // 约朋友照旧坐下
    expect(join(s, A, {}, 0)).toBe(true);
    expect(seatOf(s, A)).not.toBeNull();
  });

  it('正常的匹配房间照常开始，双方座位一开始就是满的', () => {
    const s = freshRoom(0);
    initMatch(s, { tc: '5+5', rule: 'renju', rated: true, kind: 'match' }, { pid: A, r: 1500, n: 0 }, { pid: B, r: 1500, n: 0 }, 0);
    join(s, A, { match: true }, 0);
    const v = viewFor(s, A, new Set([A]), 0, 0);
    expect(v.seated).toEqual({ black: true, white: true });
    expect(v.status).toBe('waiting');
    join(s, B, { match: true }, 0);
    expect(s.status).toBe('playing');
  });
});

describe('约朋友：换个浏览器打开也进得去', () => {
  const C = 'player-cccc';
  it('先打开的人一步没下就走了，后来的人坐下，重新开局', () => {
    const s = friendRoom();
    expect(join(s, C, { online: new Set([A, C]) }, 10)).toBe(true);
    expect(seatOf(s, C)).toBe('white');
    expect(seatOf(s, B)).toBeNull();
    expect(s.status).toBe('playing');
  });
  it('房主已经下了一手：棋留着，新来的人接着下', () => {
    const s = friendRoom({ tc: '3+2' });
    play(s, at(7, 7), 0);
    expect(join(s, C, { online: new Set([A, C]) }, 50_000)).toBe(true);
    expect(s.moves).toEqual([at(7, 7)]);
    expect(actorPid(s)).toBe(C);
    expect(s.clock?.left[C]).toBe(180_000);
    expect(play(s, at(8, 7), 51_000)).toBe(true);
  });
  it('还在线的、下过棋的、房主的座位都不会被抢', () => {
    const s = friendRoom();
    expect(join(s, C, { online: new Set([A, B, C]) }, 0)).toBe(false);
    expect(join(s, C, { online: new Set([B, C]) }, 0)).toBe(false);
    play(s, at(7, 7));
    play(s, at(8, 7));
    expect(join(s, C, { online: new Set([A, C]) }, 0)).toBe(false);
    expect(viewFor(s, C, new Set([A, C]), 1, 0).canSit).toBe(false);
  });
  it('计时局因为前一个人掉线判负以后，后来的人还能坐下开新的一盘', () => {
    const s = friendRoom({ tc: '3+2' });
    setPresence(s, new Set([A]), 0);
    tick(s, ABANDON_MS);
    expect(s.status).toBe('ended');
    expect(viewFor(s, C, new Set([A, C]), 1, 0).canSit).toBe(true);
    expect(takeSeat(s, C, new Set([A, C]), ABANDON_MS + 1)).toBe(true);
    expect(s.status).toBe('playing');
    expect(s.game).toBe(2);
    expect(s.score).toEqual({});
  });
  it('匹配局的座位不让', () => {
    const s = freshRoom(0);
    initMatch(s, { tc: '5+5', rule: 'renju', rated: true, kind: 'match' }, { pid: A, r: 1500, n: 0 }, { pid: B, r: 1500, n: 0 }, 0);
    join(s, A, {}, 0);
    join(s, B, {}, 0);
    expect(join(s, C, { online: new Set([C]) }, 0)).toBe(false);
  });
});

describe('完整围棋房间：停一手、点死子、数子', () => {
  const S = 9;
  const p = (x: number, y: number) => y * S + x;
  /** 黑白各围一边，再各停一手；白棋在黑空里有一颗死子 */
  function passed(): RoomState {
    const s = friendRoom({ go: { size: 9, target: 0 } });
    for (let y = 0; y < S; y++) {
      expect(play(s, p(3, y))).toBe(true);
      expect(play(s, p(5, y))).toBe(true);
    }
    expect(play(s, p(4, 0))).toBe(true);
    expect(play(s, p(1, 1))).toBe(true);
    expect(play(s, -1)).toBe(true);
    expect(s.scoring).toBeNull();
    expect(play(s, -1)).toBe(true);
    return s;
  }
  const agree = (s: RoomState, pid: string, rev = s.scoring!.rev, now = 0) => apply(s, pid, { t: 'agree', rev }, now);

  it('计时：数子时停表，继续下就走该下的那一方，时间到判负', () => {
    const s = friendRoom({ go: { size: 9, target: 0 }, tc: '3+2' });
    const left = (pid: string, now: number) => viewFor(s, A, new Set([A, B]), 0, now).clock!.left[seatOf(s, pid)!];
    expect(play(s, -1, 1000)).toBe(true);
    expect(play(s, -1, 2000)).toBe(true);
    expect(s.scoring).not.toBeNull();
    const b0 = left(B, 2000);
    expect(viewFor(s, A, new Set([A, B]), 0, 2000).clock!.running).toBeNull();
    expect(left(A, 90_000)).toBe(left(A, 2000));
    const a0 = left(A, 90_000);
    expect(apply(s, B, { t: 'resume' }, 90_000)).toBe(true);
    expect(left(A, 95_000)).toBe(a0 - 5000);
    expect(left(B, 95_000)).toBe(b0);
    expect(tick(s, 90_000 + a0 + 1)).toBe(true);
    expect(s.result).toMatchObject({ winner: WHITE, reason: 'timeout' });
  });

  it('吃子围棋不能停一手，路数不对的设置不收', () => {
    const s = friendRoom({ go: { size: 9, target: 5 } });
    expect(play(s, -1)).toBe(false);
    expect(friendRoom({ go: { size: 7, target: 0 } }).cfg.go).toBeUndefined();
  });

  it('两边都同意才数，数完存下死子', () => {
    const s = passed();
    expect(s.scoring).toMatchObject({ dead: [], rev: 0 });
    expect(actorPid(s)).toBeNull();
    expect(apply(s, A, { t: 'move', idx: p(0, 0), n: s.moves.length }, 0)).toBe(false);
    expect(apply(s, A, { t: 'undo' }, 0)).toBe(false);
    expect(apply(s, B, { t: 'guess', dead: [p(1, 1), 999, -4] }, 0)).toBe(true);
    expect(s.scoring!.dead).toEqual([p(1, 1)]);
    // 已经标过了：第二份估计不算
    expect(apply(s, A, { t: 'guess', dead: [] }, 0)).toBe(false);
    expect(agree(s, A)).toBe(true);
    expect(s.status).toBe('playing');
    expect(agree(s, B)).toBe(true);
    expect(s.status).toBe('ended');
    // 黑 4 列 + 1 子 = 37 + 中间单官不算；白 4 列 = 36，贴 7.5
    expect(s.result).toMatchObject({ winner: WHITE, reason: 'score', margin: 6.5 });
    expect(viewFor(s, A, new Set([A, B]), 0, 0).dead).toEqual([p(1, 1)]);
  });

  it('一方同意以后另一方又改：同意作废，用旧的版本号同意也不算', () => {
    const s = passed();
    const old = s.scoring!.rev;
    agree(s, A);
    expect(apply(s, B, { t: 'mark', idx: p(1, 1) }, 0)).toBe(true);
    expect(s.scoring!.agreed).toEqual({ black: false, white: false });
    expect(agree(s, A, old)).toBe(false);
    expect(apply(s, B, { t: 'mark', idx: p(0, 0) }, 0)).toBe(false);
  });

  it('谈不拢就接着下，从先停的一方开始', () => {
    const s = passed();
    const n = s.moves.length;
    expect(apply(s, B, { t: 'resume' }, 0)).toBe(true);
    expect(s.moves.length).toBe(n - 2);
    expect(s.scoring).toBeNull();
    expect(actorPid(s)).toBe(A);
    expect(play(s, p(0, 0))).toBe(true);
  });

  it('一方同意后另一方一直不回应，三分钟后照数', () => {
    const s = passed();
    expect(nextDeadline(s)).toBeNull();
    agree(s, A, 0, 1000);
    expect(nextDeadline(s)).toBe(1000 + SCORE_WAIT_MS);
    expect(tick(s, SCORE_WAIT_MS)).toBe(false);
    expect(tick(s, 1000 + SCORE_WAIT_MS)).toBe(true);
    expect(s.result?.reason).toBe('score');
  });

  it('再来一局换先后，死子清空；只会停一手的观众动不了', () => {
    const s = passed();
    expect(apply(s, 'player-cccc', { t: 'mark', idx: p(1, 1) }, 0)).toBe(false);
    agree(s, A);
    agree(s, B);
    apply(s, A, { t: 'rematch' }, 0);
    apply(s, B, { t: 'rematch' }, 0);
    expect(s.dead).toBeNull();
    expect(seatOf(s, A)).toBe('white');
    expect(s.moves).toEqual([]);
  });
});
