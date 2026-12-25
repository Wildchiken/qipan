// 接应页（/relay）：Mostone 主页把它放在看不见的 iframe 里，点「打开手谈」之前先问一声棋子会停在哪。
// 主页不用猜手谈长什么样：位置、大小、颜色、底色、跳转的网址都由这里回答，手谈改版时主页不用跟着改。
//   主页 → { type: 'shoutan:land', w, h }   主页 ← { type: 'shoutan:land', w, h, x, y, d, fill, edge, paper, url }
//   主页 → { type: 'shoutan:warm' }         指到、按下按钮时发：把手谈的网页、脚本、字和棋子先取好（只是路过主页的人不白下载）
// 每问一次都重新读存档。只回答 Mostone 自己的网页；说的只是画面怎么摆，不含对局。

import { DOT, savedLook, seatAt, stoneAt } from './ui/seat.ts';

const FRIENDS = /^https:\/\/(www\.)?mostone\.net$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function land(w: number, h: number): Record<string, unknown> {
  const { go, v, white, dark } = savedLook();
  const [x, y] = seatAt(w, h, v);
  const d = stoneAt(w, h);
  const t = dark ? 'dark' : 'light';
  const [fill, edge] = DOT[t][white ? 'white' : 'black'];
  const q = new URLSearchParams({ from: 'mostone', x: (x / w).toFixed(5), y: (y / h).toFixed(5), r: (d / 2).toFixed(1), t, w: String(w), h: String(h), ...(white ? { s: 'w' } : {}) });
  return { x, y, d, fill, edge, paper: DOT[t].paper, url: `${location.origin}${go ? '/go' : '/'}#${q}` };
}

let warmed = false;
/** 打开首页第一眼要用的都先取到浏览器缓存里。清单从首页的网页里读，不另抄一份 */
async function warm(): Promise<void> {
  if (warmed) return;
  warmed = true;
  const { go, dark } = savedLook();
  const html = await (await fetch(go ? '/go' : '/')).text();
  const files = new Set([...(html.match(/\/assets\/[\w.-]+\.(?:js|css)/g) ?? []), '/fonts/fonts.css', '/fonts/notoserifsc-400-home.woff2', '/fonts/notoserifsc-600-home.woff2', dark ? '/ink/stones-night.webp' : '/ink/stones.webp']);
  await Promise.allSettled([...files].map((f) => fetch(f).then((r) => r.arrayBuffer())));
}

addEventListener('message', (e: MessageEvent<{ type?: string; w?: number; h?: number }>) => {
  if (e.source !== parent || !FRIENDS.test(e.origin)) return;
  if (e.data?.type === 'shoutan:warm')
    return void warm().catch(() => {
      warmed = false;
    });
  if (e.data?.type !== 'shoutan:land') return;
  const { w, h } = e.data;
  if (typeof w !== 'number' || typeof h !== 'number' || !(w > 0 && w < 1e5 && h > 0 && h < 1e5)) return;
  parent.postMessage({ type: 'shoutan:land', w, h, ...land(w, h) }, e.origin);
});
// 只说一声「我好了」，不带内容
if (parent !== window) parent.postMessage({ type: 'shoutan:ready' }, '*');
