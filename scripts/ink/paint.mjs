// 把棋子的墨滴和两张备用的山画成图片，存进 public/ink/。改了笔法以后跑一次：
//   node scripts/ink/paint.mjs            全部（一张一个进程，同时最多 3 个）
//   node scripts/ink/paint.mjs m-home     只画一张
// 山是白底灰度图（正片叠底用），棋子带透明度。
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { stone } from '../../src/ink/brush.mjs';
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

const jobs = { stones: () => stones('stones', false), 'stones-night': () => stones('stones-night', true) };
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
