// Cloudflare Worker 入口：
//   /api/rooms/<id>/ws  转给对应的对局房间
//   /api/lobby/ws       快速匹配大厅
//   POST /api/rating    查自己的等级分（玩家编号放在请求体里，不放网址）
// 其他请求交给静态资源。

import { ROOM_ID_RE } from '../src/shared/protocol.ts';
import { Lobby } from './lobby.ts';
import { Room } from './room.ts';

export { Lobby, Room };

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  LOBBY: DurableObjectNamespace<Lobby>;
  ASSETS: Fetcher;
}

const lobby = (env: Env) => env.LOBBY.get(env.LOBBY.idFromName('lobby'));

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/);
    if (m) {
      if (!ROOM_ID_RE.test(m[1])) return new Response('Bad room id', { status: 400 });
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      const stub = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
      return stub.fetch(request);
    }
    if (url.pathname === '/api/lobby/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426 });
      }
      return lobby(env).fetch(request);
    }
    if (url.pathname === '/api/rating' && request.method === 'POST') {
      const body = await request.text();
      if (body.length > 200) return new Response('Too large', { status: 413 });
      return lobby(env).fetch('https://lobby/rating', { method: 'POST', body });
    }
    if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
