// 后台线程：现场画一座山，画完把像素交回页面（src/ui/flow.ts 负责让它洇出来）。

import { brush, hill, sheet, type Sheet } from './brush.mjs';
import { HOME, type EndScene, type Job, type Painting } from './scene.ts';

/** 几大笔：[沿山脊的位置, 离脊多深, 长, 宽, 浓淡, 干湿, 斜度] */
const RUBS = [[3.05, -0.1, 2.4, 1.5, 0.9, 0.16], [1.7, -0.1, 1.35, 1, 0.8, 0.18], [4.35, -0.1, 2.3, 1.4, 0.8, 0.18], [2.8, -0.05, 1.7, 0.85, 4.2, 0.31, 0.05], [3.72, -0.05, 2.5, 0.7, 3, 0.36, -0.06], [1.42, -0.05, 1, 0.55, 3.4, 0.33, 0.04], [0.5, -0.05, 0.8, 0.5, 2.8, 0.34, 0.03], [-0.35, -0.05, 0.5, 0.42, 2.2, 0.36, 0.03], [4.8, -0.05, 1.9, 0.9, 2.6, 0.36]];

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function noise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  let u = x - i;
  let v = y - j;
  u = u * u * (3 - 2 * u);
  v = v * v * (3 - 2 * v);
  const a = hash(i, j) * (1 - u) + hash(i + 1, j) * u;
  return a + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u - a) * v;
}

/** 每次运笔不同：大笔的位置、长短、浓淡都有一点出入 */
function rubs(vary: number): number[][] {
  if (!vary) return RUBS;
  return RUBS.map((r, i) => {
    const k = (n: number) => hash(vary + i * 7.3, n) - 0.5;
    return [r[0] + k(1) * 0.36, r[1], r[2] * (1 + k(2) * 0.4), r[3] * (1 + k(3) * 0.3), r[4] * (1 + k(4) * 0.25), r[5] + k(5) * 0.05, (r[6] ?? 0) + k(6) * 0.08];
  });
}

/** 收成像素；下沿 fade 像素淡出，左边从 left 起才慢慢有墨（让开那几行字），时间图按 0 到 1 归一 */
function pack(S: Sheet, fade: number, left: [number, number], at: (x: number, depth: number) => number): Painting {
  const { W, H, q, D, Y } = S;
  const ink = new Uint8Array(W * H);
  const side = Float32Array.from({ length: W }, (_, x) => {
    const t = left[1] > left[0] ? Math.max(0, Math.min(1, (x / W - left[0]) / (left[1] - left[0]))) : 1;
    return t * t * (3 - 2 * t);
  });
  for (let y = 0; y < H; y++) {
    const edge = Math.min(1, (H - y) / (fade * q));
    for (let x = 0, i = y * W; x < W; x++, i++) ink[i] = Math.min(255, Math.sqrt((D[i] * edge * side[x]) / 3.4) * 255 + 0.5);
  }
  const w = Math.ceil(W / 6);
  const h = Math.ceil(H / 6);
  const raw = new Float32Array(w * h);
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const x = (i / w) * W;
      const y = (j / h) * H;
      // 洇开的边是毛的：大小两层起伏
      const v = at(x / q, (y - Y[Math.min(W - 1, x | 0)]) / q) + (noise(i * 0.11, j * 0.11) - 0.5) * 0.3 + (noise(i * 0.45, j * 0.45) - 0.5) * 0.12;
      raw[j * w + i] = v;
      if (y >= Y[x | 0]) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
    }
  const when = new Uint8Array(w * h);
  for (let i = 0; i < raw.length; i++) when[i] = Math.max(0, Math.min(255, ((raw[i] - lo) / (hi - lo)) * 255));
  return { W, H, ink, w, h, when };
}

/** 小画直接收成像素，不用洇开的时间图 */
function flat(S: Omit<Sheet, 'Y'>): Painting {
  return { W: S.W, H: S.H, ink: Uint8Array.from(S.D, (d) => Math.min(255, Math.sqrt(d / 3.4) * 255 + 0.5)), w: 0, h: 0, when: new Uint8Array(0) };
}

const ease = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 一颗子悬在水上，水一圈一圈荡开，越远越淡、越断。近处（下半圈）的笔重 */
function waterArt(j: Extract<Job, { kind: 'water' }>): Painting {
  const S = sheet(j.w, j.h, j.q);
  const [cx, cy] = j.at;
  for (let i = 0; i < j.rings; i++) {
    const rx = 11 + i * 12.5 + i * i * 0.9;
    const far = i / Math.max(4, j.rings);
    let pts: [number, number, number][] = [];
    const from = noise(j.vary, i) * 6.3;
    const stroke = () => {
      if (pts.length > 5) brush(S, pts, { w: 2.6 - far * 1.1, d: 1.1 * (1 - far * 0.6), den: 1.5, load: 1.05, use: 0.45, dry: 0.08 + far * 0.2, seed: j.vary + i * 17 + pts.length });
      pts = [];
    };
    for (let k = 0; k <= 150; k++) {
      const a = from + (k / 150) * 6.2832;
      const wob = 1 + (noise(Math.cos(a) * 1.6 + i * 9 + j.vary, Math.sin(a) * 1.6 + 5) - 0.5) * 0.07;
      const near = 0.5 + 0.5 * Math.sin(a);
      const p = 0.24 + 0.4 * near + (noise(k * 0.075 + i * 31, j.vary) - 0.5) * (1 + far * 0.7);
      if (p < 0.12) stroke();
      else pts.push([cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * rx * 0.25 * wob, Math.min(1, p)]);
    }
    stroke();
  }
  // 子底下一小片倒影
  for (let y = 0; y < S.H; y++)
    for (let x = 0; x < S.W; x++) {
      const e = ((x / S.q - cx) / 15) ** 2 + ((y / S.q - cy) / 4.5) ** 2;
      if (e < 4) S.D[y * S.W + x] += 0.6 * Math.exp(-e * 1.5);
    }
  return flat(S);
}

/** 烘云托月：月亮不画，只染它周围的天，云从底下横过去 */
function moonArt(j: Extract<Job, { kind: 'moon' }>): Painting {
  const S = sheet(j.w, j.h, j.q);
  const [cx, cy] = j.at;
  const f = (x: number, y: number) => 0.5 * noise(x, y) + 0.27 * noise(x * 2.1 + 7, y * 2.1) + 0.15 * noise(x * 4.3, y * 4.3 + 3) + 0.08 * noise(x * 8.7, y * 8.7);
  for (let y = 0; y < S.H; y++)
    for (let x = 0; x < S.W; x++) {
      const X = x / S.q;
      const Y = y / S.q;
      const d = Math.hypot(X - cx, (Y - cy) * 1.15) - j.r;
      const bend = (f(X * 0.012 + j.vary, Y * 0.02) - 0.5) * 26;
      const cloud = ease(0.4, 0.72, f(X * 0.014 + j.vary, (Y + bend) * 0.052));
      const glow = Math.exp(-Math.max(0, d) / (j.r * 1.9));
      // 染到纸边以前就淡完：看不出这张画的边
      const edge = ease(0, j.w * 0.42, X) * ease(0, 26, Y + 14) * (1 - ease(j.h * 0.7, j.h, Y));
      S.D[y * S.W + x] = (0.42 * glow * (0.45 + 0.8 * cloud) + 0.4 * cloud * Math.exp(-Math.max(0, d) / 95)) * edge;
    }
  return flat(S);
}

export function paint(job: Job): Painting {
  if (job.kind === 'water') return waterArt(job);
  if (job.kind === 'moon') return moonArt(job);
  if (job.kind === 'home') {
    const c = job.wide ? HOME.wide : HOME.tall;
    const five = c.stops.map(([x, y]): [number, number] => [x * c.w, y * c.h]);
    const S = hill(c.w, c.h, job.q, five, 7, { bold: 1, thin: 0.14, rough: 0.62, rubs: rubs(job.vary), floor: c.floor, vary: job.vary });
    // 棋子刚落在山脊的某处：从它脚下往两边、往山里渗
    if (job.from) {
      const fx = job.from[0] * c.w;
      return pack(S, job.wide ? 130 : 40, job.wide ? [0.355, 0.45] : [0, 0], (x, depth) => (Math.abs(x - fx) / c.w) * 1.5 + (Math.max(0, depth) / c.h) * 0.9);
    }
    // 从山脚起，顺着山脊往上走，再往山里渗
    const x0 = job.wide ? c.w * 0.3 : 0;
    return pack(S, job.wide ? 130 : 40, job.wide ? [0.355, 0.45] : [0, 0], (x, depth) => ((x - x0) / (c.w - x0)) * 1.25 + (Math.max(0, depth) / c.h) * 0.9);
  }
  return mountain(job.scene, job.q, job.vary);
}

/** 山脊除了五颗子以外往两边怎么走：[离端点几个单位, 低多少]，左右各一条，先近后远 */
type Tail = [number, number][];
const SHAPE: Record<'flat' | 'tall' | 'up', { left: Tail; right: Tail; deep: number }> = {
  // 横：一道长岭，两头慢慢落下去
  flat: { left: [[0.6, 0.12], [1.4, 0.62], [2.6, 0.9], [4.2, 1.9], [7, 2.5], [12, 3.2], [30, 3.6]], right: [[0.6, -0.3], [1.3, -0.42], [2.2, 0.15], [3.6, 0.7], [5.2, 1.7], [9, 2.6], [30, 3.4]], deep: 3.4 },
  // 竖：一座孤峰，最上面那颗就是峰顶
  tall: { left: [[0.35, 0.4], [0.8, 1.25], [1.25, 2.3], [2, 3.4], [3.2, 4.1], [5.5, 4.5], [30, 5.4]], right: [[0.4, 0.3], [0.85, 1], [1.5, 1.7], [2.1, 2.9], [3.1, 3.7], [5.2, 4.6], [30, 5.4]], deep: 4.6 },
  // 斜：五颗子排在坡上，过了最高那颗再到山顶
  up: { left: [[0.55, 0.45], [1.5, 1.05], [3, 1.6], [5.2, 2.2], [9, 2.9], [30, 3.4]], right: [[0.55, -0.42], [1.05, -0.6], [1.7, -0.15], [2.5, 0.5], [3.6, 0.8], [5, 1.7], [9, 2.8], [30, 3.4]], deep: 3.2 },
};

function mountain(s: EndScene, q: number, vary: number): Painting {
  // "捺"向就是"撇"向照镜子；横和竖也随这盘棋左右翻，不总是一个样
  const flip = s.ridge === 'down' || (s.ridge !== 'up' && vary % 2 === 1);
  const fx = ([x, y]: [number, number]): [number, number] => [flip ? s.w - x : x, y];
  const five = s.five.map(fx).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const shape = SHAPE[s.ridge === 'down' ? 'up' : s.ridge];
  const pins = s.ridge === 'tall' ? [five[0]] : five;
  const U = Math.max(s.cell, Math.min(s.w, s.h) * 0.125);
  const k = (n: number) => hash(vary * 1.7, n) - 0.5;
  const tail = (from: [number, number], t: Tail, side: number): [number, number][] =>
    t.map(([d, low], i) => [from[0] + side * d * U * (1 + k(i + side * 20) * 0.3), from[1] + low * U * (1 + k(i + 40 + side * 20) * 0.45)]);
  const knots = [...tail(pins[0], shape.left, -1), ...tail(pins[pins.length - 1], shape.right, 1)];
  const foot = Math.max(...pins.map((p) => p[1])) + U * (s.ridge === 'tall' ? 3.2 : 1.9);
  // 脊上某处有多高：高的地方笔大、墨重、拖得长
  const line = [...pins, ...knots].sort((a, b) => a[0] - b[0]);
  const ridgeY = (x: number) => {
    const n = Math.max(1, line.findIndex((p) => p[0] >= x));
    const [[x0, y0], [x1, y1]] = [line[n - 1], line[n]];
    return y0 + (y1 - y0) * Math.max(0, Math.min(1, (x - x0) / (x1 - x0 || 1)));
  };
  // 下得越久，笔越密
  const crowd = Math.min(1, (s.mine.length + s.theirs.length) / 60);
  const strokes: number[][] = [];
  for (let x = pins[0][0] - U * 3.4, n = 0; x < Math.min(s.w, pins[pins.length - 1][0] + U * 5.5); n++) {
    const up = Math.max(0, Math.min(1.25, (foot - ridgeY(x)) / (U * 2.4)));
    const at = (x - pins[0][0]) / U;
    const r = (m: number) => hash(vary * 0.9 + n * 5.1, m);
    if (n % 2 === 0) strokes.push([at, -0.1, 0.5 + 1.9 * up * (0.7 + r(1) * 0.6), 0.75 + 0.75 * up, 0.55 + 0.4 * up, 0.17]);
    if (r(2) < 0.62 + crowd * 0.38) strokes.push([at + (r(3) - 0.5) * 0.5, -0.05, 0.45 + 1.7 * up * (0.6 + r(4) * 0.8), 0.4 + 0.4 * r(5), 2.2 + 1.9 * up * r(6), 0.31 + r(7) * 0.06, (r(8) - 0.5) * 0.12]);
    x += U * (0.95 - 0.3 * crowd) * (0.75 + r(9) * 0.5);
  }
  const S = hill(s.w, s.h, q, pins, 7 + vary, { vary, knots, unit: U, deep: shape.deep, bold: 1, rough: 0.6, rubs: strokes });
  const { W, H, D, Y } = S;

  // 远山：自己的其他子聚在哪边，哪边就起一重山；零星一两颗撑不起来
  const others = s.mine.map(fx);
  const far = new Float32Array(W);
  // 没有起山的地方不上色，不然会留一条平平的灰带
  const tint = new Float32Array(W);
  for (let i = 0; i < W; i++) {
    const x = i / q;
    let sum = 0;
    for (const [x0] of others) sum += Math.exp(-(((x - x0) / (U * 1.15)) ** 2));
    const rough = (noise((x / U) * 1.3, vary) - 0.5) * 1.1 + (noise((x / U) * 3.7, vary + 9) - 0.5) * 0.42 + (noise((x / U) * 9, vary + 21) - 0.5) * 0.14;
    const rise = 1 - Math.exp(-sum * 0.55);
    tint[i] = Math.min(1, rise / 0.35) ** 2;
    far[i] = (foot + U * 0.4 - U * rise * (3.1 + rough)) * q;
  }
  const fog = s.theirs.map(fx);
  const [l, t, r, b] = flip ? [s.w - s.clear[2], s.clear[1], s.w - s.clear[0], s.clear[3]] : s.clear;
  for (let x = 0; x < W; x++) {
    const px = x / q;
    const near = fog.filter(([fx0]) => Math.abs(fx0 - px) < U * 2.6);
    for (let y = 0; y < H; y++) {
      const i = y * W + x;
      const py = y / q;
      if (tint[x] > 0.01 && y > far[x] - 2 && y < Y[x]) {
        const dp = (y - far[x]) / (q * U);
        // 顶上一道淡墨，往下很快化进雾里
        D[i] = Math.max(D[i], 0.3 * tint[x] * Math.min(1, (y - far[x] + 2) / (3 * q)) * Math.exp(-dp / 0.6) * (0.35 + 1.1 * noise((px / U) * 1.6 + 9, (py / U) * 0.9)));
      }
      if (D[i] <= 0) continue;
      let m = 1;
      // 对手的子：雾。山脊那一线留着，五颗子才有东西可站
      const deep = (y - Y[x]) / (q * U);
      const hold = deep < 0 ? 0.6 : Math.min(1, deep / 0.7);
      for (const [x0, y0] of near) {
        const e = ((px - x0) ** 2 + ((py - y0) * 1.5) ** 2) / (U * U * 1.1);
        if (e < 5) m *= 1 - 0.6 * hold * Math.exp(-e);
      }
      // 写字的地方
      const out = Math.hypot(Math.max(l - px, 0, px - r), Math.max(t - py, 0, py - b));
      const c = Math.min(1, out / (U * 2.2));
      D[i] *= m * c * c * (3 - 2 * c);
    }
  }
  const P = pack(S, 40, [0, 0], (x, depth) => {
    let near = Infinity;
    for (const [px] of five) near = Math.min(near, Math.abs(x - px));
    // 先是五颗子底下的山脊，再往两边、往山里渗；远山最后才显出来
    return (near / U) * 0.11 + (Math.max(0, depth) / U) * 0.13 + (depth < 0 ? 0.35 : 0);
  });
  if (flip) for (const [a, w, h] of [[P.ink, P.W, P.H], [P.when, P.w, P.h]] as const) for (let y = 0; y < h; y++) a.subarray(y * w, (y + 1) * w).reverse();
  P.ridge = Float32Array.from({ length: P.W }, (_, x) => Y[flip ? P.W - 1 - x : x]);
  return P;
}

if (typeof document === 'undefined' && typeof postMessage === 'function') {
  onmessage = (e: MessageEvent<Job>) => {
    const p = paint(e.data);
    (postMessage as (m: unknown, t: Transferable[]) => void)(p, [p.ink.buffer, p.when.buffer]);
  };
}
