// 阶段三冒烟测试：快速匹配、Swap2、禁手、快捷短语、求和、等级分、掉线判负。
// 先运行 `npm run cf:dev`（本机 8787 端口），然后：
//   node scripts/match-smoke.ts [http://127.0.0.1:8787] [--slow]
// --slow 会多跑一项"掉线一分钟判负"（要等 60 多秒）。

import type { ClientMsg, LobbyServerMsg, RoomView, SayMsg } from '../src/shared/protocol.ts';

const args = process.argv.slice(2);
const slow = args.includes('--slow');
const httpBase = (args.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const wsBase = httpBase.replace(/^http/, 'ws');
const TIMEOUT = 8000;
const SIZE = 15;
const at = (x: number, y: number) => y * SIZE + x;
const rnd = () => Math.random().toString(36).slice(2, 12);

function open(path: string): Promise<WebSocket> {
  const ws = new WebSocket(`${wsBase}${path}`);
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', () => reject(new Error(`连不上 ${wsBase}${path}`)), { once: true });
  });
}

/** 等某个连接收到满足条件的消息 */
function waitMsg<T>(ws: WebSocket, pred: (m: any) => boolean, what: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', on);
      reject(new Error(`等不到：${what}`));
    }, TIMEOUT);
    const on = (e: MessageEvent) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      const m = JSON.parse(e.data);
      if (pred(m)) {
        clearTimeout(timer);
        ws.removeEventListener('message', on);
        resolve(m as T);
      }
    };
    ws.addEventListener('message', on);
  });
}

class Player {
  last: RoomView | null = null;
  readonly said: SayMsg[] = [];
  ws!: WebSocket;
  readonly name: string;
  readonly pid: string;
  constructor(name: string, pid: string) {
    this.name = name;
    this.pid = pid;
  }

  async join(room: string, extra: Partial<Extract<ClientMsg, { t: 'hello' }>> = {}): Promise<RoomView> {
    this.ws = await open(`/api/rooms/${room}/ws`);
    this.ws.addEventListener('message', (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      const m = JSON.parse(e.data);
      if (m.t === 'state') this.last = m;
      if (m.t === 'say') this.said.push(m);
    });
    const first = this.until(() => true, '第一条状态');
    this.send({ t: 'hello', pid: this.pid, name: this.name, ...extra });
    return first;
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  until(pred: (v: RoomView) => boolean, what: string): Promise<RoomView> {
    if (this.last && pred(this.last)) return Promise.resolve(this.last);
    return waitMsg<RoomView>(this.ws, (m) => m.t === 'state' && pred(m), `${this.name}：${what}`);
  }
}

let step = 0;
async function check(name: string, fn: () => Promise<void>): Promise<void> {
  step++;
  try {
    await fn();
    console.log(`✓ ${step}. ${name}`);
  } catch (e) {
    console.log(`✗ ${step}. ${name}\n   ${(e as Error).message}`);
    process.exit(1);
  }
}

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(msg);
}

const A = new Player('甲', `smokeA${rnd()}`);
const B = new Player('乙', `smokeB${rnd()}`);
let room = '';

await check('两人在大厅选同一时限，被配到同一个房间', async () => {
  const la = await open('/api/lobby/ws');
  const lb = await open('/api/lobby/ws');
  const ma = waitMsg<LobbyServerMsg>(la, (m) => m.t === 'matched', '甲配上');
  const sa = waitMsg<LobbyServerMsg>(la, (m) => m.t === 'seeking', '甲在排队');
  la.send(JSON.stringify({ t: 'seek', pid: A.pid, tc: '3+2', name: A.name }));
  const s = await sa;
  assert(s.t === 'seeking' && s.r === 1500, `新玩家等级分应为 1500：${JSON.stringify(s)}`);
  const mb = waitMsg<LobbyServerMsg>(lb, (m) => m.t === 'matched', '乙配上');
  lb.send(JSON.stringify({ t: 'seek', pid: B.pid, tc: '3+2', name: B.name }));
  const [x, y] = await Promise.all([ma, mb]);
  assert(x.t === 'matched' && y.t === 'matched' && x.room === y.room, '两人房间号不同');
  room = (x as { room: string }).room;
  la.close();
  lb.close();
});

let opener: Player;
let other: Player;

await check('进房后是职业规则、计时、计分局，从 Swap2 摆三子开始', async () => {
  await A.join(room);
  await B.join(room);
  const v = await A.until((v) => v.status === 'playing', '开始');
  assert(v.cfg.rule === 'renju' && v.cfg.tc === '3+2' && v.cfg.rated && v.cfg.kind === 'match', `房间设置不对：${JSON.stringify(v.cfg)}`);
  assert(v.opening === 'place3', `开局阶段不对：${v.opening}`);
  assert(v.clock && v.clock.left.black <= 180_000 && v.clock.left.black > 170_000, `时钟不对：${JSON.stringify(v.clock)}`);
  assert(v.ratings?.black?.r === 1500, '应带等级分');
  opener = v.you === v.actor ? A : B;
  other = opener === A ? B : A;
});

await check('外人进来只能观战', async () => {
  const C = new Player('丙', `smokeC${rnd()}`);
  const v = await C.join(room);
  assert(v.you === 'spectator', `外人坐下了：${v.you}`);
  C.ws.close();
});

await check('摆子方摆三子；后手方选执白后接着下第四手', async () => {
  const moves = [at(7, 7), at(0, 0), at(8, 5)];
  for (let i = 0; i < 3; i++) {
    opener.send({ t: 'move', idx: moves[i], n: i });
    await Promise.all([A, B].map((q) => q.until((v) => v.moves.length === i + 1, `第 ${i + 1} 子`)));
  }
  const v = await other.until((v) => v.opening === 'choose', '轮到选');
  assert(v.actor === v.you, '应该轮到后手方选');
  other.send({ t: 'choose', pick: 'white' });
  const w = await other.until((v) => v.opening === null, '开局结束');
  assert(w.you === 'white' && w.actor === 'white', `选执白后应由自己下第四手：${w.you} ${w.actor}`);
});

await check('服务器拒绝黑棋的三三禁手', async () => {
  // 黑已有 (7,7) (8,5)；白下 (0,2)，黑下 (6,7)，白下 (0,4)，黑下 (8,6) → (8,7) 是三三
  const seq: [Player, number][] = [
    [other, at(0, 2)],
    [opener, at(6, 7)],
    [other, at(0, 4)],
    [opener, at(8, 6)],
    [other, at(0, 6)],
  ];
  for (const [p, idx] of seq) {
    const n = p.last!.moves.length;
    p.send({ t: 'move', idx, n });
    await Promise.all([A, B].map((q) => q.until((v) => v.moves.length === n + 1, `落子 ${n + 1}`)));
  }
  const n = opener.last!.moves.length;
  opener.send({ t: 'move', idx: at(8, 7), n });
  const v = await opener.until((v) => v.moves.length === n, '拒绝后回到原状态');
  await new Promise((r) => setTimeout(r, 300));
  assert(opener.last!.moves.length === n && v.actor === 'black', '禁手居然下成了');
});

await check('快捷短语送达双方，乱发的被丢掉、太快的被限频', async () => {
  opener.send({ t: 'say', k: 'hello' });
  opener.send({ t: 'say', k: 'nice' }); // 2 秒内第二句：丢掉
  opener.send({ t: 'say', k: 'hack' as never });
  await new Promise((r) => setTimeout(r, 600));
  assert(other.said.length === 1 && other.said[0].k === 'hello', `对方收到：${JSON.stringify(other.said)}`);
  assert(opener.said.length === 1, '自己也应收到一条');
});

await check('求和：对方拒绝后继续下', async () => {
  other.send({ t: 'draw' });
  await opener.until((v) => !!v.draw, '收到求和');
  opener.send({ t: 'draw-reply', ok: false });
  const v = await other.until((v) => v.draw === null, '求和被拒');
  assert(v.status === 'playing', '不该结束');
});

await check('计等级分的局不能悔棋', async () => {
  const before = JSON.stringify(other.last!.moves);
  other.send({ t: 'undo' });
  await new Promise((r) => setTimeout(r, 300));
  assert(other.last!.undo === null && JSON.stringify(other.last!.moves) === before, '居然能悔棋');
});

await check('认输后报等级分：赢家加分、输家减分', async () => {
  other.send({ t: 'resign' });
  const v = await opener.until((v) => v.status === 'ended' && v.ratings?.black?.d !== undefined, '新等级分');
  const me = v.ratings![v.you as 'black' | 'white']!;
  const them = v.ratings![v.you === 'black' ? 'white' : 'black']!;
  assert(me.d! > 0 && them.d! < 0 && me.n === 1 && them.n === 1, `等级分变化不对：${JSON.stringify(v.ratings)}`);
  assert(v.score[v.you as 'black' | 'white'] === 1, '比分没记');
  const res = await fetch(`${httpBase}/api/rating`, { method: 'POST', body: JSON.stringify({ pid: opener.pid }) });
  const r = (await res.json()) as { r: number; n: number };
  assert(r.r === me.r && r.n === 1, `查询接口不一致：${JSON.stringify(r)}`);
});

await check('约朋友建房可以带时限和规则', async () => {
  const id = `smoke${rnd()}`;
  const X = new Player('丁', `smokeX${rnd()}`);
  const v = await X.join(id, { tc: '5+5', rule: 'renju', want: 'black' });
  assert(v.cfg.tc === '5+5' && v.cfg.rule === 'renju' && !v.cfg.rated && v.cfg.kind === 'friend', `设置不对：${JSON.stringify(v.cfg)}`);
  X.ws.close();
});

if (slow) {
  await check('计时局掉线一分钟判负（服务器定时器）', async () => {
    const id = `smoke${rnd()}`;
    const X = new Player('戊', `smokeX${rnd()}`);
    const Y = new Player('己', `smokeY${rnd()}`);
    await X.join(id, { tc: '3+2', want: 'black' });
    await Y.join(id);
    await X.until((v) => v.status === 'playing', '开始');
    Y.ws.close();
    const v = await X.until((v) => v.away.white !== undefined, '看到对方掉线');
    assert(v.away.white! > 55_000, `倒计时不对：${v.away.white}`);
    const end = await new Promise<RoomView>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('70 秒内没判负')), 70_000);
      X.ws.addEventListener('message', (e) => {
        const m = JSON.parse(String(e.data));
        if (m.t === 'state' && m.status === 'ended') {
          clearTimeout(timer);
          resolve(m);
        }
      });
    });
    assert(end.result?.reason === 'abandon' && end.result.winner === 1, `结果不对：${JSON.stringify(end.result)}`);
    X.ws.close();
  });
}

A.ws.close();
B.ws.close();
console.log(`\n全部通过（房间 ${room}）`);
process.exit(0);
