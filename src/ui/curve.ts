// 局势曲线：黑棋的胜率一手一手画过去，点或按着拖就跳到那一手。复盘和 AI 分析共用。

import { h, s } from './dom.ts';
import { t } from '../i18n.ts';

const W = 342;
const H = 74;

export interface CurveView {
  /** 一共几手 */
  n: number;
  /** 正在看第几手之后 */
  at: number;
  /** 第 k 手之后黑棋的胜率；还没算到的是空位，两头有的中间先连成直线 */
  rate: readonly (number | undefined)[];
  /** 失误的地方（第几手） */
  bad: readonly number[];
  top?: [string, string];
  bottom: [string | Node, string | Node];
}

export class Curve {
  readonly el = h('section', { class: 'an-curve' });
  private readonly svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'an-curve-svg', role: 'img', preserveAspectRatio: 'none' });
  private readonly topEl = h('div', { class: 'an-curve-top' });
  private readonly bottomEl = h('div', { class: 'an-curve-bottom' });
  private n = 0;

  constructor(onPick: (k: number) => void) {
    this.el.append(this.topEl, this.svg, this.bottomEl);
    const pick = (e: PointerEvent) => {
      const r = this.svg.getBoundingClientRect();
      if (r.width) onPick(Math.max(0, Math.min(this.n, Math.round(((e.clientX - r.left) / r.width) * this.n))));
    };
    // 圆点常停在最左、最右端：按在曲线外面一点也算
    this.el.addEventListener('pointerdown', (e) => {
      const r = this.svg.getBoundingClientRect();
      if (e.button || e.clientY < r.top - 6 || e.clientY > r.bottom + 6) return;
      if (e.target instanceof Element && e.target.closest('button')) return;
      this.el.setPointerCapture(e.pointerId);
      pick(e);
    });
    this.el.addEventListener('pointermove', (e) => {
      if (this.el.hasPointerCapture(e.pointerId)) pick(e);
    });
  }

  draw(v: CurveView): void {
    this.n = v.n;
    const xOf = (k: number) => (v.n ? (k / v.n) * W : 0);
    const yOf = (p: number) => H - p * H;
    const pts: [number, number][] = [];
    for (let k = 0; k <= v.n; k++) {
      const p = v.rate[k];
      if (p !== undefined) pts.push([xOf(k), yOf(p)]);
    }
    const parts: SVGElement[] = [s('rect', { x: 0, y: 0, width: W, height: H, class: 'an-bg' })];
    if (pts.length) {
      const line = pts.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join('');
      parts.push(s('path', { d: `M${pts[0][0].toFixed(1)} ${H}${line}L${pts[pts.length - 1][0].toFixed(1)} ${H}Z`, class: 'an-area' }));
    }
    parts.push(s('line', { x1: 0, y1: H / 2, x2: W, y2: H / 2, class: 'an-mid' }));
    for (const k of v.bad) {
      const p = v.rate[k];
      if (p !== undefined) parts.push(...dot(xOf(k), yOf(p), 'an-dot'));
    }
    const cx = xOf(v.at);
    parts.push(s('line', { x1: cx, y1: 0, x2: cx, y2: H, class: 'an-cursor' }));
    const cur = between(v.rate, v.at);
    if (cur !== undefined) parts.push(...dot(cx, yOf(cur), 'an-knob'));
    this.svg.replaceChildren(...parts);
    this.svg.setAttribute('aria-label', t('curveLabel'));
    this.topEl.hidden = !v.top;
    if (v.top) fill(this.topEl, v.top);
    fill(this.bottomEl, v.bottom);
  }
}

/** 图会被横着拉宽：点用圆头的线画，才总是正圆。先画一圈边，再画芯 */
const dot = (x: number, y: number, cls: string): SVGElement[] => [`${cls} rim`, cls].map((c) => s('path', { d: `M${x.toFixed(1)} ${y.toFixed(1)}h0`, class: c }));

/** 两头的字原地改：里面正按着的按钮不会被换掉 */
function fill(box: HTMLElement, items: readonly (string | Node)[]): void {
  items.forEach((x, k) => {
    const old = box.childNodes[k] as HTMLElement | undefined;
    if (typeof x !== 'string') {
      if (old !== x) old ? old.replaceWith(x) : box.append(x);
    } else if (old?.nodeName === 'SPAN') {
      if (old.textContent !== x) old.textContent = x;
    } else {
      const el = h('span', { text: x });
      old ? old.replaceWith(el) : box.append(el);
    }
  });
}

/** 第 k 手之后的胜率；没算到就按两边已有的估一个，只有一边有就是不知道 */
export function between(rate: readonly (number | undefined)[], k: number): number | undefined {
  if (rate[k] !== undefined) return rate[k];
  let a = k;
  let b = k;
  while (a >= 0 && rate[a] === undefined) a--;
  while (b < rate.length && rate[b] === undefined) b++;
  const p = rate[a];
  const q = rate[b];
  return p === undefined || q === undefined ? undefined : p + ((q - p) * (k - a)) / (b - a);
}
