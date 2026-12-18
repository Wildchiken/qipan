// 联机冒烟测试：两个玩家 + 一个观战者走完整套流程。
// 先在另一个终端运行 `npm run cf:dev`（本机 8787 端口），然后：
//   node scripts/room-smoke.ts [http://127.0.0.1:8787]

import type { ClientMsg, RoomView } from '../src/shared/protocol.ts';

const httpBase = (process.argv[2] ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const wsBase = httpBase.replace(/^http/, 'ws');
const room = `smoke${Math.random().toString(36).slice(2, 10)}`;
const TIMEOUT = 5000;

interface Waiter {
  pred: (v: RoomView) => boolean;
  resolve: (v: RoomView) => void;
}

class Client {
  last: RoomView | null = null;
  private waiters: Waiter[] = [];
  readonly name: string;
  readonly ws: WebSocket;
  private constructor(name: string, ws: WebSocket) {
    this.name = name;
    this.ws = ws;
    ws.addEventListener('message', (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      const msg = JSON.parse(e.data);
      if (msg.t !== 'state') throw new Error(`${name} 收到错误：${e.data}`);
      this.last = msg as RoomView;
      for (const w of [...this.waiters]) {
        if (w.pred(this.last)) {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          w.resolve(this.last);
        }
      }
    });
  }

  static async open(name: string, pid: string, want?: 'black' | 'white' | 'random'): Promise<Client> {
    const ws = new WebSocket(`${wsBase}/api/rooms/${room}/ws`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error(`${name} 连不上 ${wsBase}`)), { once: true });
    });
    const c = new Client(name, ws);
    c.send({ t: 'hello', pid, want });
    return c;
  }

  send(msg: ClientMsg): void {
    this.ws.send(JSON.stringify(msg));
  }

  /** 等到满足条件的状态（当前状态满足也算） */
  until(pred: (v: RoomView) => boolean, what: string): Promise<RoomView> {
    if (this.last && pred(this.last)) return Promise.resolve(this.last);
    return this.next(pred, what);
  }

  /** 只等之后收到的状态 */
  next(pred: (v: RoomView) => boolean, what: string): Promise<RoomView> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`${this.name} 等不到：${what}\n最后状态：${JSON.stringify(this.last)}`));
      }, TIMEOUT);
      this.waiters.push({
        pred,
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
    });
  }

  close(): void {
    this.ws.close();
  }
}

const idx = (x: number, y: number) => y * 15 + x;
let step = 0;
const ok = (what: string) => console.log(`✓ ${++step}. ${what}`);
function expect(cond: unknown, what: string): void {
  if (!cond) throw new Error(`不符合预期：${what}`);
}

async function http(): Promise<void> {
  const home = await fetch(`${httpBase}/`);
  expect(home.status === 200 && (await home.text()).includes('<div id="app">'), '首页返回页面');
  const deep = await fetch(`${httpBase}/r/abcdefgh23`);
  expect(deep.status === 200 && (await deep.text()).includes('<div id="app">'), '房间地址也返回页面');
  expect((await fetch(`${httpBase}/api/rooms/BAD!id/ws`)).status === 400, '非法房间号返回 400');
  expect((await fetch(`${httpBase}/api/rooms/abcdefgh/ws`)).status === 426, '不是 WebSocket 返回 426');
  expect((await fetch(`${httpBase}/api/nothing`)).status === 404, '未知接口返回 404');
  ok('网页和接口路由');
}

async function main(): Promise<void> {
  await http();

  const a = await Client.open('甲', 'smokeAlice0001', 'black');
  await a.until((v) => v.you === 'black' && v.status === 'waiting', '甲选黑并等待');
  ok('建房的人拿到自己选的黑棋，状态是等待');

  const b = await Client.open('乙', 'smokeBobby0002');
  await b.until((v) => v.you === 'white' && v.status === 'playing', '乙入座白棋');
  await a.until((v) => v.status === 'playing' && v.online.white, '甲看到乙在线');
  ok('朋友打开链接后坐白棋，对局开始');

  const w = await Client.open('观', 'smokeWatch0003');
  await w.until((v) => v.you === 'spectator', '第三人观战');
  await a.until((v) => v.spectators === 1, '甲看到 1 人观战');
  ok('第三个人进来只能观战');

  b.send({ t: 'move', idx: 0, n: 0 });
  let v = await b.next(() => true, '乙抢先落子被拒');
  expect(v.moves.length === 0, '没轮到白棋，不能下');
  a.send({ t: 'move', idx: idx(7, 7), n: 0 });
  await b.until((s) => s.moves.length === 1, '乙看到黑第一手');
  b.send({ t: 'move', idx: idx(7, 7), n: 1 });
  v = await b.next(() => true, '下在有子的位置被拒');
  expect(v.moves.length === 1, '有子的位置不能下');
  b.send({ t: 'move', idx: idx(8, 8), n: 0 });
  v = await b.next(() => true, '手数对不上被拒');
  expect(v.moves.length === 1, '手数对不上不能下');
  w.send({ t: 'move', idx: 0, n: 1 });
  ok('抢先、重复落子、过期操作都被服务器拒绝');

  const play = async (c: Client, x: number, y: number) => {
    const n = c.last!.moves.length;
    c.send({ t: 'move', idx: idx(x, y), n });
    await a.until((s) => s.moves.length === n + 1, `第 ${n + 1} 手`);
    await b.until((s) => s.moves.length === n + 1, `第 ${n + 1} 手`);
  };
  await play(b, 7, 8);
  await play(a, 8, 7);
  await play(b, 8, 8);
  await play(a, 9, 7);
  expect(!a.last!.moves.includes(0), '观战者的落子没有生效');
  ok('双方轮流落子，观战者落子无效');

  b.send({ t: 'undo' });
  await a.until((s) => s.undo === 'white', '甲收到悔棋请求');
  a.send({ t: 'undo-reply', ok: true });
  v = await b.until((s) => s.undo === null && s.moves.length === 3, '悔棋完成');
  expect(v.moves.join() === [idx(7, 7), idx(7, 8), idx(8, 7)].join(), '退回到白棋上一手之前');
  ok('悔棋：对方同意后退回到自己上一手之前');

  a.send({ t: 'undo' });
  await b.until((s) => s.undo === 'black', '乙收到悔棋请求');
  b.send({ t: 'undo-reply', ok: false });
  v = await a.until((s) => s.undo === null, '悔棋被拒');
  expect(v.moves.length === 3, '拒绝后棋局不变');
  ok('悔棋：对方拒绝后棋局不变');

  await play(b, 8, 8);
  await play(a, 9, 7);
  await play(b, 9, 8);
  await play(a, 10, 7);
  await play(b, 10, 8);
  await play(a, 11, 7);
  v = await w.until((s) => s.status === 'ended', '观战者看到终局');
  expect(v.result?.winner === 1 && v.result.reason === 'five', '黑棋五连获胜');
  expect(v.result?.line?.join() === [7, 8, 9, 10, 11].map((x) => idx(x, 7)).join(), '标出获胜的五子');
  ok('五连判定由服务器完成，三方都看到黑胜');

  const total = v.moves.length;
  expect(total === 9, '这一局共 9 手');
  b.send({ t: 'move', idx: idx(0, 0), n: total });
  v = await b.next(() => true, '终局后落子被拒');
  expect(v.moves.length === total && v.status === 'ended', '终局后不能再下');
  ok('终局后不能再落子');

  a.send({ t: 'rematch' });
  await b.until((s) => s.rematch.black, '乙看到再来一局邀请');
  b.send({ t: 'rematch' });
  await a.until((s) => s.game === 2 && s.you === 'white' && s.moves.length === 0, '甲换成白棋');
  await b.until((s) => s.game === 2 && s.you === 'black', '乙换成黑棋');
  ok('再来一局：双方同意后交换先后手');

  a.close();
  await b.until((s) => !s.online.white, '乙看到甲离线');
  const a2 = await Client.open('甲（重连）', 'smokeAlice0001');
  await a2.until((s) => s.you === 'white' && s.game === 2, '甲重连后还是白棋');
  await b.until((s) => s.online.white, '乙看到甲回来');
  ok('断线重连后回到原来的座位');

  b.send({ t: 'resign' });
  v = await a2.until((s) => s.status === 'ended', '乙认输');
  expect(v.result?.winner === 2 && v.result.reason === 'resign', '白棋因对方认输获胜');
  ok('认输');

  for (const c of [a2, b, w]) c.close();
  console.log(`\n全部通过（房间 ${room}）`);
}

main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`✗ ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  },
);
