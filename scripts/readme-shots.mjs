// 用无头 Chromium（CDP）给 README 拍截图和录对局动图
// 先开着本机服务（http://localhost:8788），再运行：node scripts/readme-shots.mjs <输出目录>
// 需要 Playwright 缓存里的 chrome-headless-shell；拍完用 ffmpeg 转成 docs/门面 里的 jpg 和 gif
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2];
const BASE = 'http://localhost:8788';
const BIN = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const PORT = 9338;
mkdirSync(OUT, { recursive: true });
mkdirSync(`${OUT}/frames`, { recursive: true });

const proc = spawn(BIN, [`--remote-debugging-port=${PORT}`, '--hide-scrollbars', '--user-data-dir=' + OUT + '/profile', 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ver;
for (let i = 0; i < 50; i++) {
  try { ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await sleep(200); }
}
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
const casted = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === 'Page.screencastFrame') {
    const n = casted.length;
    writeFileSync(`${OUT}/frames/c${String(n).padStart(4, '0')}.png`, Buffer.from(m.params.data, 'base64'));
    casted.push(m.params.metadata.timestamp);
    ws.send(JSON.stringify({ id: 900000 + n, method: 'Page.screencastFrameAck', params: { sessionId: m.params.sessionId } }));
  }
});
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id;
  pending.set(i, (m) => (m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result)));
  ws.send(JSON.stringify({ id: i, method, params }));
});
const js = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
};
await send('Page.enable');
await send('Runtime.enable');

async function setup(w, h, scale, dark, mobile) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile });
  await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
}
async function go(path, wait = 1200) {
  await send('Page.navigate', { url: BASE + path });
  await sleep(wait);
}
async function shot(name, fmt = 'png') {
  const r = await send('Page.captureScreenshot', { format: fmt, quality: fmt === 'jpeg' ? 88 : undefined });
  writeFileSync(`${OUT}/${name}`, Buffer.from(r.data, 'base64'));
}
// 在棋盘第 (x,y) 点上点一下（关掉落子确认，一点就下）
const TAP = `
  window.__tap = (x, y) => { const svg = document.querySelector('.game .board svg'); const m = svg.getScreenCTM(); const p = svg.createSVGPoint(); p.x = x; p.y = y; const q = p.matrixTransform(m);
    const el = document.querySelector('.game .board'); for (const type of ['pointerdown','pointerup']) el.dispatchEvent(new PointerEvent(type, { clientX: q.x, clientY: q.y, bubbles: true, pointerId: 1, button: 0, isPrimary: true, pointerType: 'mouse' })); };`;
const fresh = (extra = '') => `localStorage.clear(); localStorage.setItem('qipan.lang','zh'); localStorage.setItem('qipan.settings', JSON.stringify({confirm:false, sound:false, vibrate:false, theme:'system', board:'paper', stones:'yunzi', coords:false, nickname:'小石'})); ${extra} return 1;`;

// —— 1. 手机：五子棋对局（浅色），复盘分析 ——
await setup(390, 844, 2, false, true);
await go('/');
await js(fresh());
await go('/', 2500);
await shot('m-home-light.png');
const GAME = [[7,7],[8,8],[6,8],[6,6],[8,6],[9,9],[5,9],[4,10],[9,5]];
const startLocal = `document.querySelector('[data-mode=local]').click(); return 1;`;
async function play(moves, gap) {
  for (const [x, y] of moves) { await js(`__tap(${x},${y}); return 1;`); await sleep(gap); }
}
await js(startLocal);
// 先走近棋墩，再进棋盘
await sleep(1900);
await js(TAP + 'return 1;');
let frame = 0;
await send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 780, maxHeight: 1688 });
await sleep(800);
await play(GAME, 750);
await sleep(3600);
await send('Page.stopScreencast');
await sleep(300);
writeFileSync(`${OUT}/frames/times.json`, JSON.stringify(casted));
await shot('m-game-end-light.png');
// 复盘分析
await js(`[...document.querySelectorAll('.finale button, .end-buttons button')].find(b=>/复盘|Analy/.test(b.textContent))?.click(); return 1;`);
await sleep(5000);
await js(`[...document.querySelectorAll('button')].find(b=>/败着/.test(b.textContent) && b.textContent.length < 20)?.click(); return 1;`);
await sleep(800);
await shot('m-analysis-light.png');

// —— 2. 手机深色：吃子围棋 ——
await setup(390, 844, 2, true, true);
await go('/go');
await js(`localStorage.setItem('qipan.lastGame','go'); return 1;`);
await go('/go', 2500);
await shot('m-go-home-dark.png');
await js(`if (!document.querySelector('.by-pic [data-action=start-ai]')) document.querySelector('[data-mode=capture]').click(); await new Promise(r=>setTimeout(r,900)); (document.querySelector('.by-pic [data-action=start-ai]')).click(); return 1;`);
await sleep(1500);
await js(TAP + 'return 1;');
for (const [x, y] of [[4, 4], [3, 3], [5, 5], [2, 4], [4, 2], [6, 3]]) {
  const before = await js(`return document.querySelectorAll('.game .board .st').length`);
  await js(`__tap(${x},${y}); return 1;`);
  for (let i = 0; i < 30; i++) {
    await sleep(100);
    const n = await js(`return document.querySelectorAll('.game .board .st').length`);
    if (n !== before && n !== before + 1) break;
    if (n >= before + 2) break;
  }
  await sleep(500);
  if (await js(`return !!document.querySelector('.finale, .end-buttons')`)) break;
}
await js(`document.querySelector('[data-action=libs]')?.click(); return 1;`);
await sleep(600);
await shot('m-go-dark.png');

// —— 3. 电脑：同屏对局下到一半，浅色、深色 ——
await setup(1440, 900, 1, false, false);
await js(`localStorage.setItem('qipan.lastGame','gomoku'); localStorage.removeItem('qipan.local'); return 1;`);
await go('/', 2500);
await shot('d-home-light.png');
await js(startLocal);
// 先走近棋墩，再进棋盘
await sleep(1900);
await js(TAP + 'return 1;');
await play(GAME.slice(0, 7), 350);
await sleep(800);
await shot('d-game-light.png');
await setup(1440, 900, 1, true, false);
await sleep(800);
await shot('d-game-dark.png');

ws.close();
proc.kill();
console.log('frames', casted.length);
