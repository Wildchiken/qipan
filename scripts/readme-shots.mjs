// 用无头 Chromium（CDP）给中英文 README 拍图，直接写进 docs/门面/zh 和 docs/门面/en：
//   home-light.jpg、home-dark.jpg 首页；play.gif 一盘五子棋下到成山；lab.jpg AI 分析；go.jpg 围棋首页（深色）
// 先开着本机服务（http://localhost:8788），再运行：node scripts/readme-shots.mjs zh（或 en）
// 需要 Playwright 缓存里的 chrome-headless-shell，和 ffmpeg
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LANG = process.argv[2] === 'en' ? 'en' : 'zh';
const DEST = `docs/门面/${LANG}`;
mkdirSync(DEST, { recursive: true });
const OUT = mkdtempSync(join(tmpdir(), 'readme-'));
const BASE = 'http://localhost:8788';
const BIN = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const PORT = LANG === 'en' ? 9339 : 9338;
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
const fresh = (extra = '') => `localStorage.clear(); localStorage.setItem('qipan.lang','${LANG}'); localStorage.setItem('qipan.settings', JSON.stringify({confirm:false, sound:false, vibrate:false, theme:'system', board:'paper', stones:'yunzi', coords:false, nickname:'小石'})); ${extra} return 1;`;

const ff = (...a) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', ...a]);
const jpg = async (name, width) => {
  await shot(`${name}.png`);
  ff('-i', `${OUT}/${name}.png`, '-vf', `scale=${width}:-2:flags=lanczos`, '-q:v', '3', `${DEST}/${name}.jpg`);
};
const at = (x, y) => y * 15 + x;

// —— 首页：电脑，浅色和深色 ——
for (const dark of [false, true]) {
  await setup(1440, 810, 2, dark, false);
  await go('/');
  await js(fresh());
  await go('/', 2600);
  await jpg(dark ? 'home-dark' : 'home-light', 1800);
}

// —— 一盘五子棋：下到连五，长成一座山 ——
const GAME = [[7, 7], [8, 8], [6, 8], [6, 6], [8, 6], [9, 9], [5, 9], [4, 10], [9, 5]];
await setup(390, 844, 2, false, true);
await go('/local', 1600);
await js(TAP + 'return 1;');
await send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 780, maxHeight: 1688 });
await sleep(700);
for (const [x, y] of GAME) {
  await js(`__tap(${x},${y}); return 1;`);
  await sleep(640);
}
await sleep(3400);
await send('Page.stopScreencast');
await sleep(300);
const line = casted.map((t, i) => `file 'c${String(i).padStart(4, '0')}.png'\nduration ${(casted[i + 1] !== undefined ? casted[i + 1] - t : 2.4).toFixed(4)}`);
writeFileSync(`${OUT}/frames/list.txt`, `${line.join('\n')}\nfile 'c${String(casted.length - 1).padStart(4, '0')}.png'\n`);
ff('-f', 'concat', '-safe', '0', '-i', `${OUT}/frames/list.txt`, '-vf', 'fps=15,scale=420:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=48:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', `${DEST}/play.gif`);

// —— AI 分析：导入一盘，停在胜负还没定的地方 ——
const LONG = [[7, 7], [8, 6], [6, 6], [8, 8], [8, 7], [6, 7], [7, 6], [5, 6], [7, 5], [7, 8], [9, 8], [7, 4], [6, 5], [5, 5], [8, 5], [9, 5], [6, 3], [5, 4], [5, 3], [9, 7]];
await go('/', 600);
await js(`localStorage.setItem('qipan.lab.gomoku', JSON.stringify({ v: 1, size: 15, mode: 'turn', boards: {}, line: { size: 15, base: 0, black: null, white: null, rule: 'free', openEnd: 0, at: 9, branch: [], plies: ${JSON.stringify(LONG.map(([x, y], k) => [at(x, y), (k % 2) + 1]))} } })); return 1;`);
await go('/analyze', 1500);
for (let i = 0; i < 80 && (await js(`return /算曲线|Drawing/.test(document.querySelector('.lab-curve').textContent)`)); i++) await sleep(250);
await sleep(1500);
await jpg('lab', 600);

// —— 围棋首页，深色 ——
await setup(390, 844, 2, true, true);
await go('/go', 2600);
await jpg('go', 600);

ws.close();
proc.kill();
await sleep(300);
rmSync(OUT, { recursive: true, force: true });
