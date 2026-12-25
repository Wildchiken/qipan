// 联机陪练机器人：一个人测试联机时，让它当对手。
// 它会坐进房间的空位，用电脑棋力（默认 2 档）落子，同意悔棋和再来一局，拒绝和棋；
// 职业规则下会走 Swap2 开局，不下禁手。
//   node scripts/room-bot.ts <房间号> [档位 1-5] [http://127.0.0.1:8787]
//   node scripts/room-bot.ts --match <3+2|5+5|10+10|none> [档位] [地址]   先去快速匹配排队
// 围棋房间也能陪练：吃子围棋用自带的电脑；完整围棋随便下几手，对方停一手它就跟着停，对方同意数子它就同意。
// 环境变量 BOT_PICK=black|white|place2 决定 Swap2 时选什么（默认 white）。

import { Engine } from '../src/ai/engine.ts';
import { levelConfig } from '../src/ai/levels.ts';
import { SIZE, colorOfMove, legalFor, replay } from '../src/game/rules.ts';
import { chooseGoMove } from '../src/go/ai.ts';
import { PASS, isLegal, replayGo } from '../src/go/rules.ts';
import type { ClientMsg, LobbyServerMsg, OpeningPick, RoomView } from '../src/shared/protocol.ts';

const argv = process.argv.slice(2);
const matchMode = argv[0] === '--match';
const [target, levelArg, baseArg] = matchMode ? argv.slice(1) : argv;
if (!target) {
  console.error('用法：node scripts/room-bot.ts <房间号|--match 时限> [档位] [地址]');
  process.exit(1);
}
const level = Number(levelArg ?? 2);
const wsBase = (baseArg ?? 'http://127.0.0.1:8787').replace(/^http/, 'ws').replace(/\/$/, '');
const pid = `bot${Math.random().toString(36).slice(2, 12)}`;
const pick = (process.env.BOT_PICK ?? 'white') as OpeningPick;
const engine = new Engine(15);
let roomId = matchMode ? '' : target;
let thinkingFor = '';
let greeted = false;

let ws: WebSocket;
const send = (msg: ClientMsg) => ws.send(JSON.stringify(msg));

function seek(): void {
  const lobby = new WebSocket(`${wsBase}/api/lobby/ws`);
  lobby.addEventListener('open', () => {
    const tc = target === 'none' ? null : target;
    lobby.send(JSON.stringify({ t: 'seek', pid, tc, name: '陪练机器人' }));
    console.log(`机器人在大厅排队（${target}）`);
  });
  lobby.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data)) as LobbyServerMsg;
    if (m.t === 'matched') {
      roomId = m.room;
      console.log(`配上了：房间 ${roomId}`);
      lobby.close();
      connect();
    }
  });
}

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
    thinkingFor = '';
    setTimeout(connect, 1000);
  });
}

let quitting = false;

/** 开局摆子：天元附近找空点 */
function openingStone(v: RoomView): number {
  const spots = [[7, 7], [8, 6], [8, 8], [6, 8], [9, 9], [6, 6], [9, 7], [5, 7]];
  const board = replay(v.moves).board;
  for (const [x, y] of spots) if (!board[y * SIZE + x]) return y * SIZE + x;
  return board.findIndex((c) => !c);
}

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
  if (v.undo && v.undo !== v.you) {
    console.log('对方请求悔棋：同意');
    send({ t: 'undo-reply', ok: true });
    return;
  }
  if (v.draw && v.draw !== v.you) {
    console.log('对方提出和棋：拒绝');
    send({ t: 'draw-reply', ok: false });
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
  if (v.scoring) {
    // 对方可能选"继续下"，棋会退回到同样的手数：那时要重新应
    thinkingFor = '';
    const other = v.you === 'black' ? 'white' : 'black';
    if (v.scoring.agreed[other] && !v.scoring.agreed[v.you]) {
      console.log(`对方同意数子（死子 ${v.scoring.dead.length} 颗）：同意`);
      send({ t: 'agree', rev: v.scoring.rev });
    }
    return;
  }
  if (v.status !== 'playing' || v.actor !== v.you || v.undo) return;
  if (!greeted) {
    greeted = true;
    send({ t: 'say', k: 'hello' });
  }
  const n = v.moves.length;
  const key = `${v.game}:${n}:${v.opening}`;
  if (thinkingFor === key) return;
  thinkingFor = key;
  setTimeout(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (v.opening === 'choose' || v.opening === 'choose2') {
      const p: OpeningPick = v.opening === 'choose2' && pick === 'place2' ? 'black' : pick;
      console.log(`Swap2：选 ${p}`);
      send({ t: 'choose', pick: p });
      return;
    }
    if (v.opening === 'place3' || v.opening === 'place2') {
      send({ t: 'move', idx: openingStone(v), n });
      return;
    }
    const { go } = v.cfg;
    if (go) {
      const s = replayGo(v.moves, go.size);
      const idx = go.target === 0 && v.moves[n - 1] === PASS ? PASS : chooseGoMove(s, go.target || 5, level > 2 ? 3 : level > 1 ? 2 : 1);
      send({ t: 'move', idx: idx >= 0 && isLegal(s, idx) ? idx : PASS, n });
      return;
    }
    const mine = colorOfMove(n);
    engine.setPosition(v.moves, v.cfg.rule);
    let idx = engine.choose(mine, levelConfig(level));
    const board = replay(v.moves).board;
    if (idx < 0 || !legalFor(board, idx, mine, v.cfg.rule)) {
      // 没有好点：换一个能下的
      idx = board.findIndex((_, i) => legalFor(board, i, mine, v.cfg.rule));
    }
    if (idx >= 0) send({ t: 'move', idx, n });
  }, 700);
}

process.on('SIGINT', () => {
  quitting = true;
  ws?.close();
  process.exit(0);
});

if (matchMode) seek();
else connect();
