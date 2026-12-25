// 把棋子的墨滴和两张备用的山画成图片，存进 public/ink/。改了笔法以后跑一次：
//   node scripts/ink/paint.mjs            全部（一张一个进程，同时最多 3 个）
//   node scripts/ink/paint.mjs m-home     只画一张
// 山是白底灰度图（正片叠底用），棋子带透明度。
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fbm, stone } from '../../src/ink/brush.mjs';
import { paint } from '../../src/ink/worker.ts';

const OUT = fileURLToPath(new URL('../../public/ink/', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
// 需要本机装有 ffmpeg 和 cwebp
function save(name, W, H, px, fmt, args) {
  const png = `${OUT}${name}.png`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', fmt, '-s', `${W}x${H}`, '-i', 'pipe:0', '-frames:v', '1', png], { input: px });
  execFileSync('cwebp', ['-quiet', ...args, '-m', '6', png, '-o', `${OUT}${name}.webp`]);
  unlinkSync(png);
}

/** 首页的山：网站里是现场画的，这里存两张定稿，给分享图、图标和太慢的手机用 */
function home(name, wide, q) {
  const { W, H, ink } = paint({ kind: 'home', wide, q, vary: 0 });
  const px = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const d = 3.4 * (ink[i] / 255) ** 2;
    [1.05, 1, 0.965].forEach((k, c) => { px[i * 3 + c] = 255 * (Math.exp(-d * k) + [0.05, 0.062, 0.066][c] * (1 - Math.exp(-d))) + (d > 0.004 ? Math.random() * 0.98 : 0.98); });
  }
  save(name, W, H, px, 'rgb24', ['-q', '74']);
}

/** 棋子：五行是五种轮廓，左列黑子、右列白子。
    白天墨是黑的，黑子洇满、白子留白；夜里墨是月光，白子洇满、黑子只剩一圈光 */
function stones(name, night) {
  const V = 5, n = 192, W = n * 2, px = Buffer.alloc(W * n * V * 4);
  const ink = night ? [243, 246, 246] : [13, 16, 17];
  for (let v = 0; v < V; v++)
    for (const white of [0, 1]) {
      const ring = !!white !== night;
      const { tone, body } = stone(n, v, ring);
      const under = night ? (ring ? [8, 10, 11] : [176, 183, 186]) : ring ? [255, 255, 255] : [243, 245, 245];
      for (let i = 0; i < n * n; i++) {
        const a = body[i], t = a ? tone[i] / a : 1, o = ((v * n + ((i / n) | 0)) * W + white * n + (i % n)) * 4;
        for (let c = 0; c < 3; c++) px[o + c] = Math.round(under[c] + (ink[c] - under[c]) * t);
        px[o + 3] = Math.round(a * 255);
      }
    }
  save(name, W, n * V, px, 'rgba', ['-q', '82', '-alpha_q', '90']);
}

/** 手机首页「和电脑下」底下那一笔：横着一抹，圆头起笔，越走越干，收笔一丝丝散开。只存浓淡（透明度），颜色由样式给，深色模式直接换色 */
function stroke() {
  const q = 3, W = 280 * q, H = 84 * q, px = Buffer.alloc(W * H * 4);
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const x = i / q, t = (x - 8) / 266;
      // 笔走的路微微上扬，中间宽两头窄
      const mid = 43 - 3 * t + 2.2 * Math.sin(t * 5.2 + 0.4);
      const half = 31 * (0.86 + 0.14 * Math.sin(Math.min(1, t * 1.25) * Math.PI)) + (fbm(x * 0.035, 3, 3) - 0.5) * 7;
      const v = (j / q - mid) / half;
      if (Math.abs(v) > 1.15) continue;
      // 每根毛起得早晚、走得远近都不一样；顺着笔的方向断续
      const hair = fbm(v * 13 + 40, x * 0.006, 4), fine = fbm(v * 46 + 9, x * 0.02, 3);
      const from = 8 + 17 * v * v + (fbm(v * 5 + 2, 7, 3) - 0.5) * 12;
      const to = 276 - 30 * Math.abs(v + 0.15) ** 1.6 - 46 * smooth(0.42, 0.7, hair) - 18 * (fine - 0.35);
      const dry = smooth(0.66, 1.02, t) * 0.75 + smooth(0.72, 1, Math.abs(v)) * 0.32;
      let a = smooth(from - 1.4, from + 1.6, x) * (1 - smooth(to - 9, to + 3, x)) * (1 - smooth(0.93, 1.03, Math.abs(v) + (fine - 0.5) * 0.12));
      a *= smooth(dry - 0.2, dry + 0.06, 0.62 * fine + 0.38 * hair);
      a *= 0.93 + 0.07 * fbm(x * 0.03, j / q * 0.08, 3);
      px[(j * W + i) * 4 + 3] = Math.round(255 * a);
    }
  save('../../src/ink/stroke', W, H, px, 'rgba', ['-q', '60', '-alpha_q', '60']);
}

const jobs = { stroke, stones: () => stones('stones', false), 'stones-night': () => stones('stones-night', true) };
jobs['m-home'] = () => home('m-home', false, 2.6);
jobs['d-home'] = () => home('d-home', true, 1.7);

mkdirSync(OUT, { recursive: true });
const only = process.argv[2];
if (only) jobs[only]();
else {
  const todo = Object.keys(jobs);
  const next = async () => { for (let n; (n = todo.shift()); ) await new Promise((ok, no) => spawn(process.execPath, [SELF, n], { stdio: 'inherit' }).on('exit', (c) => (c ? no(new Error(n)) : ok()))); };
  await Promise.all([next(), next(), next()]);
}
