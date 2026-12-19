// 分享图：按设计稿"分享图 · 3:4"用 Canvas 画一张宣纸风格的终局图（1080×1440）。
// 棋盘、双方、结果印章、日期竖排、底部二维码指向棋谱链接。

import { getLang, t } from '../i18n.ts';
import { BLACK, SIZE as FIVE_SIZE, colorOfMove, fiveThrough, replay, type Rule } from '../game/rules.ts';
import { replayGo, type GoCfg } from '../go/rules.ts';
import { goSubtitle } from '../go/view.ts';
import { endHowText } from '../modes/format.ts';
import { starPoints } from './board.ts';
import { sideName, type GameSource } from '../modes/game-source.ts';
import { makeQr } from './qr.ts';

const W = 1080;
const H = 1440;
const PAPER = '#f1eadb';
const INK = '#1c1a17';
const INK2 = '#5e574c';
const INK3 = '#8e8574';
const SEAL = '#b5382a';
const SERIF = "'Noto Serif SC', 'Songti SC', 'STSong', 'SimSun', serif";
const BRUSH = "'Ma Shan Zheng', 'STXingkai', 'Xingkai SC', 'KaiTi', " + SERIF;
const SANS = "-apple-system, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

const CN_DIGITS = '〇一二三四五六七八九';

/** 二〇二六年十二月十八日 */
function chineseDate(ts: number): string {
  const d = new Date(ts);
  const y = String(d.getFullYear()).split('').map((c) => CN_DIGITS[+c]).join('');
  const num = (n: number) => (n < 10 ? CN_DIGITS[n] : n < 20 ? '十' + (n % 10 ? CN_DIGITS[n % 10] : '') : CN_DIGITS[Math.floor(n / 10)] + '十' + (n % 10 ? CN_DIGITS[n % 10] : ''));
  return `${y}年${num(d.getMonth() + 1)}月${num(d.getDate())}日`;
}

async function fontsReady(): Promise<void> {
  if (!document.fonts) return;
  const wait = Promise.all([
    document.fonts.load(`80px 'Ma Shan Zheng'`, '一局五子胜'),
    document.fonts.load(`600 30px 'Noto Serif SC'`, '五子连珠共手'),
    document.fonts.load(`900 30px 'Noto Serif SC'`, '黑胜白和'),
  ]).catch(() => undefined);
  await Promise.race([wait, new Promise((r) => setTimeout(r, 1500))]);
}

function paper(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  // 纸纹：大块的淡斑 + 细颗粒
  const rnd = mulberry(7);
  for (let i = 0; i < 26; i++) {
    const x = rnd() * W;
    const y = rnd() * H;
    const r = 120 + rnd() * 260;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(115, 92, 56, 0.045)');
    g.addColorStop(1, 'rgba(115, 92, 56, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * 14;
    d[i] += n;
    d[i + 1] += n * 0.9;
    d[i + 2] += n * 0.75;
  }
  ctx.putImageData(img, 0, 0);
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function board(ctx: CanvasRenderingContext2D, x0: number, y0: number, size: number, moves: readonly number[], rule: Rule, go?: GoCfg, deadList?: readonly number[]): void {
  const dead = new Set(deadList ?? []);
  const SIZE = go?.size ?? FIVE_SIZE;
  const M = 1.05;
  const span = SIZE - 1 + M * 2;
  const cell = size / span;
  const px = (i: number) => x0 + (M + i) * cell;

  ctx.save();
  ctx.shadowColor = 'rgba(70, 45, 15, 0.28)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 18;
  ctx.fillStyle = '#ebdfc6';
  ctx.fillRect(x0, y0, size, size);
  ctx.restore();
  ctx.strokeStyle = 'rgba(70, 50, 20, 0.12)';
  ctx.lineWidth = 2;
  ctx.strokeRect(x0 + 1, y0 + 1, size - 2, size - 2);

  // 外框细线
  ctx.strokeStyle = 'rgba(38, 34, 29, 0.5)';
  ctx.lineWidth = cell * 0.02;
  const f = 0.38 * cell;
  ctx.strokeRect(px(0) - f, y0 + M * cell - f, (SIZE - 1) * cell + f * 2, (SIZE - 1) * cell + f * 2);
  // 棋线
  ctx.strokeStyle = 'rgba(38, 34, 29, 0.62)';
  ctx.lineWidth = Math.max(1, cell * 0.026);
  ctx.beginPath();
  for (let i = 1; i < SIZE - 1; i++) {
    ctx.moveTo(px(0), y0 + (M + i) * cell);
    ctx.lineTo(px(SIZE - 1), y0 + (M + i) * cell);
    ctx.moveTo(px(i), y0 + M * cell);
    ctx.lineTo(px(i), y0 + (M + SIZE - 1) * cell);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(38, 34, 29, 0.85)';
  ctx.lineWidth = cell * 0.05;
  ctx.strokeRect(px(0), y0 + M * cell, (SIZE - 1) * cell, (SIZE - 1) * cell);
  ctx.fillStyle = '#26221d';
  for (const [sx, sy] of starPoints(SIZE)) {
    ctx.beginPath();
    ctx.arc(px(sx), y0 + (M + sy) * cell, cell * 0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // 围棋有提子：画终局局面；五子棋按手数画（同样是终局）
  const goBoard = go ? replayGo(moves, SIZE).board : null;
  const five = go ? null : replay(moves, SIZE, rule);
  const line = five?.result?.reason === 'five' ? fiveThrough(five.board, moves[moves.length - 1], SIZE, rule) : null;
  const at = (i: number): [number, number] => [px(i % SIZE), y0 + (M + Math.floor(i / SIZE)) * cell];

  // 朱砂线在棋子下面
  if (line) {
    const [ax, ay] = at(line[0]);
    const [bx, by] = at(line[line.length - 1]);
    const ux = Math.sign(bx - ax) * cell * 0.45;
    const uy = Math.sign(by - ay) * cell * 0.45;
    ctx.strokeStyle = SEAL;
    ctx.lineCap = 'round';
    ctx.lineWidth = cell * 0.09;
    ctx.beginPath();
    ctx.moveTo(ax - ux, ay - uy);
    ctx.lineTo(bx + ux, by + uy);
    ctx.stroke();
  }

  const r = cell * 0.47;
  const placed: [number, boolean][] = goBoard
    ? [...goBoard].flatMap((c, i) => (c ? [[i, c === BLACK] as [number, boolean]] : []))
    : moves.map((m, n) => [m, colorOfMove(n) === BLACK]);
  placed.forEach(([m, black]) => {
    const [cx, cy] = at(m);
    ctx.save();
    // 数子时判成死子的：画淡一些
    if (dead.has(m)) ctx.globalAlpha = 0.4;
    ctx.shadowColor = 'rgba(40, 28, 12, 0.38)';
    ctx.shadowBlur = r * 0.35;
    ctx.shadowOffsetY = r * 0.14;
    const g = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.38, r * 0.05, cx, cy, r);
    if (black) {
      g.addColorStop(0, '#57514a');
      g.addColorStop(0.45, '#22201c');
      g.addColorStop(1, '#0d0c0a');
    } else {
      g.addColorStop(0, '#fffdf8');
      g.addColorStop(0.6, '#f1ece2');
      g.addColorStop(1, '#d4ccbb');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  if (line) {
    for (const i of line) {
      const [cx, cy] = at(i);
      ctx.fillStyle = '#c2412f';
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function seal(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, text: string): void {
  ctx.save();
  ctx.translate(x + s / 2, y + s / 2);
  ctx.rotate((-7 * Math.PI) / 180);
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = SEAL;
  roundRect(ctx, -s / 2, -s / 2, s, s, 8);
  ctx.fill();
  ctx.strokeStyle = 'rgba(247, 241, 228, 0.6)';
  ctx.lineWidth = 4;
  roundRect(ctx, -s / 2 + 8, -s / 2 + 8, s - 16, s - 16, 4);
  ctx.stroke();
  ctx.fillStyle = '#f7f1e4';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const chars = [...text];
  if (chars.length === 2) {
    // 竖排两个字，从右往左读的印章习惯：一列
    ctx.font = `900 ${s * 0.34}px ${SERIF}`;
    ctx.fillText(chars[0], 0, -s * 0.2);
    ctx.fillText(chars[1], 0, s * 0.2);
  } else {
    ctx.font = `900 ${s * 0.5}px ${SERIF}`;
    ctx.fillText(text, 0, s * 0.02);
  }
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function qr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number): void {
  const code = makeQr(url);
  const quiet = 2;
  const n = code.size + quiet * 2;
  const u = size / n;
  ctx.fillStyle = PAPER;
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = INK;
  for (let r = 0; r < code.size; r++)
    for (let c = 0; c < code.size; c++)
      if (code.modules[r][c]) ctx.fillRect(x + (c + quiet) * u, y + (r + quiet) * u, Math.ceil(u), Math.ceil(u));
}

export function resultSealText(src: GameSource): string {
  const r = src.result;
  if (!r) return '';
  if (r.winner === 0) return '和';
  return r.winner === BLACK ? '黑胜' : '白胜';
}

export async function drawShareImage(src: GameSource, url: string): Promise<HTMLCanvasElement> {
  await fontsReady();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  paper(ctx);

  // 双线边框
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.strokeRect(34, 34, W - 68, H - 68);
  ctx.lineWidth = 2;
  ctx.strokeRect(47, 47, W - 94, H - 94);

  const zh = getLang() === 'zh';
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `${zh ? 148 : 96}px ${zh ? BRUSH : SERIF}`;
  ctx.fillText(src.go ? (src.go.target === 0 ? t('goFullTitle') : t('goTitle')) : t('imgTitle'), 96, 214);

  // 黑方 执黑 对 白方 执白
  const b = sideName(src, BLACK);
  const w = sideName(src, 2);
  let x = 96;
  const y = 274;
  const seg = (text: string, bold: boolean) => {
    ctx.font = `${bold ? 900 : 400} 34px ${SERIF}`;
    ctx.fillText(text, x, y);
    x += ctx.measureText(text).width;
  };
  seg(b, true);
  seg(` ${t('playsBlack')}　${t('imgVs')}　`, false);
  seg(w, true);
  seg(` ${t('playsWhite')}`, false);

  // 日期竖排
  if (zh) {
    ctx.font = `28px ${SERIF}`;
    ctx.fillStyle = INK2;
    ctx.textAlign = 'center';
    [...chineseDate(src.date)].forEach((ch, i) => ctx.fillText(ch, W - 108, 128 + i * 34));
  } else {
    ctx.font = `26px ${SERIF}`;
    ctx.fillStyle = INK2;
    ctx.textAlign = 'right';
    ctx.fillText(new Date(src.date).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }), W - 96, 130);
  }

  const bs = 768;
  const bx = (W - bs) / 2;
  const by = 330;
  board(ctx, bx, by, bs, src.moves, src.rule, src.go, src.dead);
  const sealText = resultSealText(src);
  if (sealText) seal(ctx, bx + bs - 60 - 168, by + bs + 32 - 168, 168, sealText);

  // 底部
  const qs = 156;
  const qx = W - 96 - qs;
  const qy = H - 80 - qs;
  qr(ctx, url, qx, qy, qs);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.strokeRect(qx, qy, qs, qs);

  ctx.textAlign = 'left';
  ctx.fillStyle = INK;
  const how = endHowText(src.result, src.go?.target);
  const goSub = src.go ? goSubtitle(src.go.size, src.go.target) : '';
  ctx.font = `600 32px ${SERIF}`;
  ctx.fillText([goSub, how, t('movesCount', { n: src.moves.length })].filter(Boolean).join(' · '), 96, H - 80 - 92);
  ctx.font = `26px ${SANS}`;
  ctx.fillStyle = INK2;
  wrap(ctx, t('imgFooter'), 96, H - 80 - 50, qx - 96 - 32, 34);
  ctx.font = `26px ${SERIF}`;
  ctx.fillStyle = INK3;
  ctx.fillText(`${t('siteName')} · ${location.host}`, 96, H - 80 + 2);
  return canvas;
}

/** 一行放不下就截到两行 */
function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, lh: number): void {
  if (ctx.measureText(text).width <= max) {
    ctx.fillText(text, x, y);
    return;
  }
  const cut = text.includes('：') ? text.indexOf('：') + 1 : Math.floor(text.length / 2);
  ctx.fillText(text.slice(0, cut), x, y - lh / 2);
  ctx.fillText(text.slice(cut), x, y + lh / 2);
}
