// 分享图（1080×1440）：谁赢了、双方、棋盘，背后是那座山；日期竖排，底部二维码指向棋谱链接。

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
const PAPER = '#f3f5f5';
const INK = '#0d1011';
const INK2 = '#4d575c';
const SERIF = "'Noto Serif SC', 'Songti SC', 'STSong', 'SimSun', serif";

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
    document.fonts.load(`400 30px 'Noto Serif SC'`, '执黑对白'),
    document.fonts.load(`600 30px 'Noto Serif SC'`, '五子连珠共手'),
  ]).catch(() => undefined);
  await Promise.race([wait, new Promise((r) => setTimeout(r, 1500))]);
}

const image = (src: string) =>
  new Promise<HTMLImageElement | null>((ok) => {
    const im = new Image();
    im.onload = () => ok(im);
    im.onerror = () => ok(null);
    im.src = src;
  });

function board(ctx: CanvasRenderingContext2D, ink: HTMLImageElement | null, x0: number, y0: number, size: number, moves: readonly number[], rule: Rule, go?: GoCfg, deadList?: readonly number[]): void {
  const dead = new Set(deadList ?? []);
  const SIZE = go?.size ?? FIVE_SIZE;
  const M = 1.05;
  const span = SIZE - 1 + M * 2;
  const cell = size / span;
  const px = (i: number) => x0 + (M + i) * cell;

  // 棋线
  ctx.strokeStyle = 'rgba(13, 16, 17, 0.42)';
  ctx.lineWidth = Math.max(1, cell * 0.026);
  ctx.beginPath();
  for (let i = 1; i < SIZE - 1; i++) {
    ctx.moveTo(px(0), y0 + (M + i) * cell);
    ctx.lineTo(px(SIZE - 1), y0 + (M + i) * cell);
    ctx.moveTo(px(i), y0 + M * cell);
    ctx.lineTo(px(i), y0 + (M + SIZE - 1) * cell);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(13, 16, 17, 0.62)';
  ctx.lineWidth = cell * 0.05;
  ctx.strokeRect(px(0), y0 + M * cell, (SIZE - 1) * cell, (SIZE - 1) * cell);
  ctx.fillStyle = 'rgba(13, 16, 17, 0.72)';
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

  // 连成的那一笔在棋子下面
  if (line) {
    const [ax, ay] = at(line[0]);
    const [bx, by] = at(line[line.length - 1]);
    const ux = Math.sign(bx - ax) * cell * 0.45;
    const uy = Math.sign(by - ay) * cell * 0.45;
    ctx.strokeStyle = INK;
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
    if (ink) {
      // 和棋盘上同一张墨滴图：左列黑、右列白，五种里挑一种，转个角度；子占一格图的 63%
      const n = ink.naturalHeight / 5;
      const d = (r * 2) / 0.63;
      ctx.translate(cx, cy);
      ctx.rotate((m * 137 * Math.PI) / 180);
      ctx.drawImage(ink, black ? 0 : n, n * ((m * 7) % 5), n, n, -d / 2, -d / 2, d, d);
    } else {
      ctx.fillStyle = black ? INK : '#fff';
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = r * 0.12;
      ctx.stroke();
    }
    ctx.restore();
  });

  if (line) {
    for (const i of line) {
      const [cx, cy] = at(i);
      ctx.fillStyle = placed.find(([m]) => m === i)?.[1] ? PAPER : INK;
      ctx.beginPath();
      ctx.arc(cx, cy, cell * 0.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function qr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number): void {
  const code = makeQr(url);
  const quiet = 2;
  const n = code.size + quiet * 2;
  const u = size / n;
  ctx.fillStyle = INK;
  for (let r = 0; r < code.size; r++)
    for (let c = 0; c < code.size; c++)
      if (code.modules[r][c]) ctx.fillRect(x + (c + quiet) * u, y + (r + quiet) * u, Math.ceil(u), Math.ceil(u));
}

/** 标题：谁赢了；没有结果的写棋种 */
function headline(src: GameSource): string {
  const r = src.result;
  if (!r) return src.go ? t('gameGo') : t('gameGomoku');
  return t(r.winner === 0 ? 'draw' : r.winner === BLACK ? 'blackWins' : 'whiteWins');
}

export async function drawShareImage(src: GameSource, url: string): Promise<HTMLCanvasElement> {
  const [hill, ink] = await Promise.all([image('/ink/m-home.webp'), image('/ink/stones.webp'), fontsReady()]);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);
  // 背后那座山，和对局时一样只剩影子
  if (hill) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = 0.2;
    ctx.drawImage(hill, 0, 60, W, (W * hill.naturalHeight) / hill.naturalWidth);
    ctx.restore();
  }

  const zh = getLang() === 'zh';
  const X = 84;
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `600 ${zh ? 104 : 88}px ${SERIF}`;
  ctx.fillText(headline(src), X, 176);

  // 黑方 执黑 对 白方 执白
  let x = X + 4;
  const seg = (text: string, bold: boolean) => {
    ctx.font = `${bold ? 600 : 400} 34px ${SERIF}`;
    ctx.fillStyle = bold ? INK : INK2;
    ctx.fillText(text, x, 246);
    x += ctx.measureText(text).width;
  };
  seg(sideName(src, BLACK), true);
  seg(` ${t('playsBlack')}　${t('imgVs')}　`, false);
  seg(sideName(src, 2), true);
  seg(` ${t('playsWhite')}`, false);

  // 日期竖排
  ctx.fillStyle = INK2;
  if (zh) {
    ctx.font = `28px ${SERIF}`;
    ctx.textAlign = 'center';
    [...chineseDate(src.date)].forEach((ch, i) => ctx.fillText(ch, W - 84, 84 + i * 34));
  } else {
    ctx.font = `26px ${SERIF}`;
    ctx.textAlign = 'right';
    ctx.fillText(new Date(src.date).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }), W - X, 110);
  }

  // 棋线左边和标题对齐
  const span = (src.go?.size ?? FIVE_SIZE) + 1.1;
  const bs = (816 * span) / (span - 2.1);
  board(ctx, ink, X - (1.05 * bs) / span, 316 - (1.05 * bs) / span, bs, src.moves, src.rule, src.go, src.dead);

  // 底部
  const qs = 176;
  const qx = W - X - qs + 8;
  const qy = H - 72 - qs;
  qr(ctx, url, qx, qy, qs);

  ctx.textAlign = 'left';
  ctx.fillStyle = INK;
  const how = endHowText(src.result, src.go?.target);
  const goSub = src.go ? goSubtitle(src.go.size, src.go.target) : '';
  ctx.font = `600 32px ${SERIF}`;
  ctx.fillText([goSub, how, t('movesCount', { n: src.moves.length })].filter(Boolean).join(zh ? '，' : ', '), X, H - 80 - 100);
  ctx.font = `26px ${SERIF}`;
  ctx.fillStyle = INK2;
  wrap(ctx, t('imgFooter'), X, H - 80 - 50, qx - X - 32, 34);
  ctx.fillText(`${t('siteName')} ${location.host}`, X, H - 80 + 4);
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
