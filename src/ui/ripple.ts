// 船在水里的倒影：一行一行随水波左右晃，离船越远晃得越大，水纹往外走。
// 图是从船那幅画里分出来的（ink/home/ripple*.webp，原画第 505 行往下那一截），棋子的倒影在这里补上。

import { h } from './dom.ts';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** 一条多高（原画的像素） */
const ROW = 3;

/** 在倒影图上补一颗子：横的位置、高低都按船上那颗子（home.css 的 .bob .pst）对称过来 */
function withStone(img: HTMLImageElement, white: boolean): HTMLCanvasElement {
  const c = h('canvas', { width: img.naturalWidth, height: img.naturalHeight });
  const g = c.getContext('2d')!;
  const k = c.width / 1200;
  g.drawImage(img, 0, 0);
  g.save();
  g.scale(k, k);
  g.beginPath();
  g.ellipse(948, 122, 50, 42, 0, 0, Math.PI * 2);
  g.globalAlpha = 0.2;
  g.fillStyle = g.strokeStyle = '#141617';
  g.lineWidth = 5;
  white ? g.stroke() : g.fill();
  // 水光横着切开几道
  g.globalAlpha = 0.7;
  g.globalCompositeOperation = 'destination-out';
  for (const [y, t] of [[112, 3], [138, 5]]) g.fillRect(885, y, 126, t);
  g.restore();
  return c;
}

/** img 是还没（或已经）取回来的倒影图；返回叠在它上面的画布 */
export function ripple(img: HTMLImageElement, white: boolean): HTMLCanvasElement {
  const el = h('canvas', { class: 'ripple', 'aria-hidden': 'true' });
  let src: HTMLCanvasElement | null = null;
  let raf = 0;
  let last = 0;
  const draw = (now: number) => {
    const g = el.getContext('2d')!;
    const { width: W, height: H } = el;
    const k = W / 1200;
    const s = now / 1000;
    g.clearRect(0, 0, W, H);
    for (let y = 0; y < H; y += ROW) {
      const d = y / k;
      const amp = (1.5 + d * 0.045) * k;
      const x = calm() ? 0 : amp * (Math.sin(d * 0.05 - s * 1.7) + 0.5 * Math.sin(d * 0.12 - s * 2.6 + 1));
      const up = calm() ? 0 : 2.2 * k * Math.sin(d * 0.07 - s * 1.9);
      g.drawImage(src!, 0, Math.max(0, Math.min(H - ROW, y + up)), W, ROW, x, y, W, ROW);
    }
  };
  const step = (now: number) => {
    raf = requestAnimationFrame(step);
    // 一秒三十张够了；换成围棋时船不在画里，不用画
    if (now - last < 32 || el.closest('.weiqi')) return;
    last = now;
    draw(now);
  };
  const ready = async () => {
    // Safari：取回来了但还没解码的图画不出来
    await img.decode().catch(() => undefined);
    if (src || !img.naturalWidth) return;
    src = withStone(img, white);
    el.width = src.width;
    el.height = src.height;
    draw(performance.now());
    if (calm()) return;
    // 看得见才动
    new IntersectionObserver(([e]) => {
      cancelAnimationFrame(raf);
      if (e.isIntersecting) raf = requestAnimationFrame(step);
    }).observe(el);
  };
  img.addEventListener('load', () => void ready());
  if (img.complete && img.src) void ready();
  return el;
}
