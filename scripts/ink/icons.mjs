// 图标和分享卡片图：用山和墨滴的图拼成网页，再用无头 Chromium 拍下来。
// 用法：node scripts/ink/icons.mjs（需要 Playwright 缓存里的 chrome-headless-shell、ffmpeg；先跑过 paint.mjs）
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const cache = join(homedir(), 'Library/Caches/ms-playwright');
const dir = readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell')).sort().pop();
const bin = join(cache, dir, readdirSync(join(cache, dir)).find((x) => x.startsWith('chrome')), 'chrome-headless-shell');
const tmp = mkdtempSync(join(tmpdir(), 'icons-'));
const pub = `file://${resolve('public')}`;

const stone = (x, y, d, v = 2) => `<i style="position:absolute;left:${x - d / 1.26}px;top:${y - d / 1.26}px;width:${d / 0.63}px;height:${d / 0.63}px;background:url(${pub}/ink/stones.webp) 0 ${v * 25}%/200% 500%"></i>`;
const page = (body) => `<!doctype html><meta charset="utf-8"><style>@import url(${pub}/fonts/fonts.css);*{margin:0;box-sizing:border-box}html,body{height:100%}body{background:#f3f5f5;overflow:hidden;position:relative;color:#0d1011;font-family:'Noto Serif SC','Songti SC',serif}img{position:absolute;mix-blend-mode:multiply}</style>${body}`;

function shoot(name, w, h, body) {
  const f = join(tmp, `${name}.html`);
  writeFileSync(f, page(body));
  const png = join(tmp, `${name}.png`);
  execFileSync(bin, [`--screenshot=${png}`, `--window-size=${w},${h}`, '--hide-scrollbars', '--allow-file-access-from-files', '--virtual-time-budget=3000', `file://${f}`], { stdio: 'ignore' });
  return png;
}

// 山脊取竖屏那座山的上半截，墨滴停在半山腰
const icon = (pad) => `<img src="${pub}/ink/m-home.webp" style="width:${900 - pad}px;left:${-330 + pad * 0.6}px;top:${-60 + pad * 0.5}px">${stone(190 + pad * 0.35, 190 + pad * 0.1, 190 - pad * 0.3)}`;
const ff = (src, out, ...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, ...a, out]);

const any = shoot('icon', 512, 512, icon(0));
const mask = shoot('mask', 512, 512, icon(130));
ff(any, 'public/icons/icon-512.png');
ff(any, 'public/icons/icon-192.png', '-vf', 'scale=192:192:flags=lanczos');
ff(any, 'public/icons/apple-touch-icon.png', '-vf', 'scale=180:180:flags=lanczos');
ff(mask, 'public/icons/maskable-512.png');
const og = shoot('og', 1200, 630, `<img src="${pub}/ink/d-home.webp" style="width:1200px;height:750px;left:0;top:-60px">
  <h1 style="position:absolute;left:84px;top:70px;font-size:124px;font-weight:600;line-height:1.12;writing-mode:vertical-rl">手谈</h1>
  <p style="position:absolute;left:84px;bottom:112px;font-size:44px;font-weight:600">五子棋和围棋</p>
  <p style="position:absolute;left:84px;bottom:66px;font-size:27px;color:#4d575c">不用登录，打开就下</p>${stone(808, 336, 66)}`);
ff(og, 'public/og.jpg', '-q:v', '3');
// GitHub 仓库的分享图（在仓库设置里手动上传）
ff(og, 'docs/门面/social-preview.png', '-vf', 'scale=1280:-2:flags=lanczos,crop=1280:640');
rmSync(tmp, { recursive: true, force: true });
