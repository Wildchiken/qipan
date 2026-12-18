// 联机陪练机器人：一个人测试"约朋友下"时，让它当对手。
// 它会坐进房间的空位，用电脑棋力（默认 2 档）落子，同意悔棋和再来一局。
//   node scripts/room-bot.ts <房间号> [档位 1-5] [http://127.0.0.1:8787]

import { Engine } from '../src/ai/engine.ts';
import { levelConfig } from '../src/ai/levels.ts';
import { colorOfMove } from '../src/game/rules.ts';
import type { ClientMsg, RoomView } from '../src/shared/protocol.ts';

const [roomId, levelArg, baseArg] = process.argv.slice(2);
if (!roomId) {
  console.error('用法：node scripts/room-bot.ts <房间号> [档位] [地址]');
  process.exit(1);
}
const level = Number(levelArg ?? 2);
const wsBase = (baseArg ?? 'http://127.0.0.1:8787').replace(/^http/, 'ws').replace(/\/$/, '');
const pid = `bot${Math.random().toString(36).slice(2, 12)}`;
const engine = new Engine(15);
let thinkingFor = -1;

let ws: WebSocket;
const send = (msg: ClientMsg) => ws.send(JSON.stringify(msg));

function connect(): void {
  ws = new WebSocket(`${wsBase}/api/rooms/${roomId}/ws`);
  ws.addEventListener('open', () => {
    console.log(`机器人已连接房间 ${roomId}（${level} 档）`);
    send({ t: 'hello', pid, name: '陪练机器人' });
  });
  ws.addEventListener('message', (e) => onMessage(e.data));
  // 本机服务器重启时会断开，过一秒用同一个身份重连，回到原来的座位
  ws.addEventListener('close', () => {
    if (quitting) return;
    console.log('连接断开，1 秒后重连');
    thinkingFor = -1;
    setTimeout(connect, 1000);
  });
}

let quitting = false;

function onMessage(data: unknown): void {
  if (typeof data !== 'string' || data === 'pong') return;
  const v = JSON.parse(data) as RoomView;
  if (v.t !== 'state') return;
  if (v.you === 'spectator') {
    console.log('房间已满，机器人只能观战，退出');
    quitting = true;
    ws.close();
    process.exit(0);
  }
  const mine = v.you === 'black' ? 1 : 2;
  if (v.undo && v.undo !== v.you) {
    console.log('对方请求悔棋：同意');
    send({ t: 'undo-reply', ok: true });
    return;
  }
  if (v.status === 'ended') {
    const other = v.you === 'black' ? 'white' : 'black';
    if (v.rematch[other] && !v.rematch[v.you]) {
      console.log('对方想再来一局：同意');
      send({ t: 'rematch' });
    }
    return;
  }
  if (v.status !== 'playing' || colorOfMove(v.moves.length) !== mine || v.undo) return;
  const n = v.moves.length;
  if (thinkingFor === n) return;
  thinkingFor = n;
  setTimeout(() => {
    engine.setPosition(v.moves);
    const idx = engine.choose(mine, levelConfig(level));
    if (idx >= 0 && ws.readyState === WebSocket.OPEN) send({ t: 'move', idx, n });
    thinkingFor = -1;
  }, 400);
}

process.on('SIGINT', () => {
  quitting = true;
  ws.close();
  process.exit(0);
});

connect();
