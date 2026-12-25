// 首页那幅画：江上的船、亭子、棋墩、水里的棋盘，和山摆在同一张纸上。每一处画的就是它做的事，点哪处就走近哪处。
// 匹配等待页（match.ts）用的是同一幅画，已经走到船跟前，所以从首页过去画面不断。
// 山不在这里：它是现场画的，在 #peak 里（peak.ts），两边按同样的比例摆。

import { h } from './dom.ts';
import { ripple } from './ripple.ts';

export type Place = 'match' | 'capture' | 'friend' | 'local' | 'lab';
type Slot = 'water' | 'friend' | 'local' | 'lab';
const slotOf = (p: Place): Slot => (p === 'match' || p === 'capture' ? 'water' : p);

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 画里的两张棋盘上摆着的子：[横, 竖, 白子吗] */
type Men = readonly (readonly [number, number, 0 | 1])[];
const DESK5: Men = [[7, 7, 0], [8, 6, 1], [8, 8, 0], [6, 6, 1], [9, 9, 0], [8, 7, 1], [6, 8, 0], [7, 9, 1], [10, 10, 0], [6, 7, 1], [11, 11, 0]];
const DESK19: Men = [[15, 3, 0], [3, 3, 1], [3, 15, 0], [15, 15, 1], [13, 16, 0], [16, 12, 1], [9, 15, 0], [5, 2, 1], [2, 6, 0], [15, 8, 1], [10, 3, 0], [9, 9, 1], [4, 10, 0]];
const LAB5: Men = [[7, 7, 0], [8, 6, 1], [8, 8, 0], [6, 6, 1], [6, 7, 0], [5, 7, 1], [7, 6, 0], [7, 5, 1], [9, 9, 0], [6, 8, 1]];
const LAB19: Men = [[15, 3, 0], [3, 3, 1], [3, 15, 0], [15, 15, 1], [8, 9, 0], [9, 9, 1], [8, 8, 0], [10, 9, 1], [9, 7, 0], [9, 8, 1], [10, 8, 0], [12, 10, 1], [9, 10, 0], [12, 8, 1], [10, 10, 0], [11, 11, 1]];
/** AI 分析：浮上来的三个好点 */
const GOOD5 = [[10, 10], [7, 8], [5, 6]] as const;
const GOOD19 = [[11, 9], [15, 9], [3, 9]] as const;
/** 吃子：白子三面被围，第四颗黑子（最后一个）落下来就提走 */
const TAKE: Men = [[3, 2, 1], [2, 2, 0], [3, 1, 0], [4, 2, 0], [3, 3, 0]];

const src = (name: string) => `/ink/home/${name}.webp`;
/** 只有一种棋才用得到的画：先不下载，轮到它或者闲下来再取（Picture.need） */
const ONLY: Record<string, 'gomoku' | 'go'> = { hull: 'gomoku', hull2: 'gomoku', ripple: 'gomoku', ripple2: 'gomoku', desk: 'gomoku', mirror: 'gomoku', cut: 'go', 'desk-go': 'go', 'mirror-go': 'go' };
const img = (name: string) => h('img', { ...(ONLY[name] ? { 'data-name': name } : { src: src(name) }), alt: '', draggable: 'false' });
const man = (cls = '') => h('i', { class: `pst ${cls}` });
const span = (cls: string, ...kids: (Node | null)[]) => h('span', { class: cls }, ...kids);

/** 船的倒影：船往上浮，它往下走 */
const sea = (name: string, white: boolean) => {
  const i = img(name);
  return span('sea', i, ripple(i, white));
};

/** 斜着看的棋盘上一个交叉点在图里的位置。和画棋盘时（docs/设计稿/重置/）用的是同一个算法 */
function spot(el: HTMLElement, x: number, y: number, m: number, up: number, high: number): HTMLElement {
  const k = Math.pow(y / m, 1.18);
  el.style.left = `${((350 + (x / m - 0.5) * 2 * (178 + 112 * k)) / 7).toFixed(2)}%`;
  el.style.top = `${(((96 + 190 * k - up) / high) * 100).toFixed(2)}%`;
  return el;
}

const men = (list: Men, m: number, cls: string, up: number, high: number) =>
  list.map(([x, y, w], i) => {
    const e = h('i', { class: `man ${cls}`, style: `--i:${i}` }, man(w ? 'w' : ''));
    return spot(e, x, y, m, up, high);
  });
const good = (list: readonly (readonly [number, number])[], m: number, cls: string) => list.map(([x, y], i) => spot(h('i', { class: `good ${cls}${i ? '' : ' best'}`, style: `--i:${i}` }, h('b', { text: String(i + 1) })), x, y, m, 66, 330));

const DRAW: Record<Slot, (part?: Place) => HTMLElement[]> = {
  water: (only) => [
    ...(only === 'capture' ? [] : [span('a2', sea('ripple2', true), span('bob', img('hull2'), man('w'))), span('a1', sea('ripple', false), span('bob', img('hull'), man()))]),
    ...(only === 'match' ? [] : [span('e0', img('cut'), ...TAKE.map(([x, y, w], i) => spot(h('i', { class: `x x${i}` }, man(w ? 'w' : '')), x, y, 5, 66, 330)))]),
  ],
  friend: () => [span('b0', img('slope-d')), span('b1', img('pav')), man('b2'), man('w b3'), span('b4', img('guest'))],
  local: () => [
    span('c2', img('jar2'), img('lid2')),
    span('c0', span('two', img('desk'), img('desk-go'), ...men(DESK5, 14, 'five', 0, 400), ...men(DESK19, 18, 'nineteen', 0, 400))),
    span('c1', img('jar1'), img('lid1')),
  ],
  lab: () => [span('d0', span('two', img('mirror'), img('mirror-go'), ...men(LAB5, 14, 'five', 66, 330), ...men(LAB19, 18, 'nineteen', 66, 330)), ...good(GOOD5, 14, 'five'), ...good(GOOD19, 18, 'nineteen'))],
};

/** 四处各在屏幕哪里（宽、高的比例）。竖屏排成岸边一线：横的是第几格，竖的是画的底边，名字都在它下面同一条线上 */
const AT = {
  wide: { friend: [0.315, 0.335], water: [0.17, 0.56], lab: [0.335, 0.72], local: [0.15, 0.845] },
  tall: { water: [0, 0.8], friend: [1, 0.8], local: [2, 0.8], lab: [3, 0.8] },
} satisfies Record<string, Record<Slot, [number, number]>>;
/** 走近时放大几倍。竖屏平时画得小，走近后和以前一样大 */
const near = ({ W, wide, u }: PictureLayout, k: number) => (wide ? 1.9 : (Math.min(180 * u, W * 0.465) * 1.7) / (k * 200));
/** 竖屏一格多宽 */
const cell = (W: number) => (W - 20) / 4;

/** 页面 → 它上面的画，换页过渡（transition.ts）要用 */
export const pictureOf = new WeakMap<HTMLElement, Picture>();

export interface PictureLayout {
  W: number;
  H: number;
  wide: boolean;
  /** 一个尺度单位：设计稿上的 1px 在这块屏幕上是多少 */
  u: number;
}

export function measure(): PictureLayout {
  const W = innerWidth;
  const H = innerHeight;
  const wide = W / H >= 1.2;
  return { W, H, wide, u: wide ? H / 900 : Math.min(W / 390, H / 844) };
}

let first = true;

export class Picture {
  readonly el = h('div', { class: 'world' });
  readonly spots = new Map<Slot, HTMLButtonElement>();
  private readonly far = h('img', { class: 'far', src: '/ink/home/far.webp', alt: '', draggable: 'false' });
  private readonly river = h('img', { class: 'river', src: '/ink/home/water.webp', alt: '', draggable: 'false' });
  private near: { at: Place; panel: boolean } | null = null;
  private k = 1;

  /** only：只画这一处（匹配等待页）；onPick：点了哪处 */
  constructor(
    only: Place | null,
    private readonly onPick?: (p: Place) => void,
  ) {
    this.el.append(this.far);
    if (!only) this.el.append(this.river);
    for (const slot of only ? [slotOf(only)] : (['water', 'friend', 'local', 'lab'] as const)) {
      const b = h('button', { type: 'button', class: 'spot', 'data-slot': slot }, span('pic', ...DRAW[slot](only ?? undefined)), span('name'));
      if (this.onPick) this.wire(b);
      this.spots.set(slot, b);
      this.el.append(b);
    }
    this.layout();
    if (only) this.need(only === 'match' ? 'gomoku' : 'go');
  }

  /** 这种棋要用的画现在就取，另一种的等页面闲下来再取 */
  private need(kind: 'gomoku' | 'go'): void {
    const load = (k: 'gomoku' | 'go') => {
      for (const i of this.el.querySelectorAll<HTMLImageElement>('img[data-name]')) {
        if (ONLY[i.dataset.name!] !== k) continue;
        i.src = src(i.dataset.name!);
        delete i.dataset.name;
      }
    };
    load(kind);
    if (first) this.whenDrawn();
    first = false;
    const rest = () => setTimeout(() => load(kind === 'go' ? 'gomoku' : 'go'), 1200);
    document.readyState === 'complete' ? rest() : addEventListener('load', rest, { once: true });
  }

  /** 第一次打开、图还在路上：每处等自己的图齐了再淡进来，不一张张突然冒出来。名字不等，照样能点 */
  private whenDrawn(): void {
    for (const e of this.el.querySelectorAll<HTMLElement>('.far, .river, .pic')) {
      const imgs = (e instanceof HTMLImageElement ? [e] : [...e.querySelectorAll('img')]).filter((i) => i.src);
      if (!imgs.length || imgs.every((i) => i.complete)) continue;
      const a = e.animate([{ opacity: 0, offset: 0 }], { duration: 420, easing: 'ease-out', fill: 'backwards', id: 'late' });
      a.pause();
      void Promise.allSettled(imgs.map((i) => i.decode())).then(() => a.play());
    }
  }

  /** 指到（或按下）时这一处先动一下；手指划过去不算点 */
  private wire(b: HTMLButtonElement): void {
    const live = (on: boolean) => b.classList.toggle('live', on);
    let from: { x: number; y: number } | null = null;
    let slid = false;
    const up = () => b.classList.remove('pressed');
    b.addEventListener('pointerenter', (e) => e.pointerType === 'mouse' && live(true));
    b.addEventListener('pointerleave', () => (live(false), up()));
    b.addEventListener('focus', () => b.matches(':focus-visible') && live(true));
    b.addEventListener('blur', () => live(false));
    b.addEventListener('pointerdown', (e) => {
      from = { x: e.clientX, y: e.clientY };
      slid = false;
      b.classList.add('pressed');
      live(true);
    });
    b.addEventListener('pointerup', (e) => {
      up();
      if (e.pointerType !== 'mouse') live(false);
      slid = !!from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 12;
    });
    b.addEventListener('pointercancel', () => (up(), live(false)));
    b.addEventListener('click', () => {
      const skip = slid;
      slid = false;
      if (!skip) this.onPick?.(b.dataset.mode as Place);
    });
  }

  /** 这一处叫什么、是哪种玩法 */
  label(slot: Slot, mode: Place, name: string, note?: string): void {
    const b = this.spots.get(slot);
    if (!b) return;
    b.dataset.mode = mode;
    b.querySelector('.name')!.replaceChildren(name, ...(note ? [h('small', { text: note })] : []));
  }

  /** 五子棋、围棋：画里的棋盘跟着换，旧子一颗颗提走，新子一颗颗落下 */
  setGo(go: boolean): void {
    this.el.classList.toggle('weiqi', go);
    this.need(go ? 'go' : 'gomoku');
  }

  layout(): PictureLayout {
    const L = measure();
    const { W, H, wide, u } = L;
    const w = wide ? Math.min(265 * u, W * 0.2) : Math.min(120 * u, W * 0.31);
    this.k = w / 200;
    const set = (k: string, v: string | number) => this.el.style.setProperty(k, String(v));
    set('--w', `${w}px`);
    set('--cw', `${wide ? w : cell(W)}px`);
    set('--k', this.k);
    set('--z', this.k * near(L, this.k));
    set('--fn', `${clamp((wide ? 21 : 16) * u, wide ? 15 : 14, 26)}px`);
    for (const [slot, b] of this.spots) {
      const [x, y] = this.at(slot, L);
      Object.assign(b.style, { left: `${x}px`, top: `${y}px` });
    }
    Object.assign(this.far.style, { width: `${W * (wide ? 1.05 : 2)}px`, left: `${W * (wide ? -0.42 : -0.5)}px`, top: `${H * (wide ? 0.26 : 0.8) - (wide ? 0 : W * 0.27)}px`, opacity: wide ? '.55' : '.22' });
    Object.assign(this.river.style, { width: `${W * (wide ? 0.62 : 1.3)}px`, left: `${W * (wide ? -0.06 : -0.2)}px`, top: `${H * (wide ? 0.5 : 0.6)}px` });
    if (this.near) this.quietly(() => this.aim(L));
    return L;
  }

  private at(slot: Slot, { W, H, wide }: PictureLayout): [number, number] {
    const [x, y] = AT[wide ? 'wide' : 'tall'][slot];
    return wide ? [x * W, y * H] : [10 + cell(W) * (x + 0.5), y * H - this.k * 63 + 23];
  }

  private aim(L: PictureLayout): void {
    const { at, panel } = this.near!;
    const [x, y] = this.at(slotOf(at), L);
    const k = near(L, this.k);
    // 边上要放几行选项：横屏画在左、字在右，竖屏画在上、字在下
    const tx = L.W * (panel && L.wide ? 0.34 : 0.5);
    const ty = L.H * (panel && !L.wide ? 0.23 : 0.42);
    const top = y - (this.k * 126 + 46) * 0.1;
    this.el.style.transform = `translate(${(tx - x * k).toFixed(1)}px, ${(ty - top * k).toFixed(1)}px) scale(${k})`;
  }

  private quietly(f: () => void): void {
    this.el.classList.add('still');
    f();
    void this.el.offsetWidth;
    this.el.classList.remove('still');
  }

  /** 走近一处，别的都隐去。now：不走，直接在跟前 */
  come(at: Place, panel: boolean, now = false): void {
    const go = () => {
      this.near = { at, panel };
      this.el.dataset.at = at;
      this.el.classList.add('near');
      this.el.inert = true;
      for (const [slot, b] of this.spots) {
        b.classList.toggle('here', slot === slotOf(at));
        b.classList.remove('live', 'pressed', 'met');
      }
      this.aim(measure());
    };
    now || calm() ? this.quietly(go) : go();
  }

  /** 退回来，整幅画都在 */
  leave(): void {
    if (!this.near) return;
    this.near = null;
    this.el.classList.remove('near');
    this.el.inert = false;
    this.el.style.transform = '';
    for (const b of this.spots.values()) b.classList.remove('here', 'met', 'live');
  }

  /** 人来了：对面的船划过来 */
  met(): void {
    for (const b of this.spots.values()) if (b.classList.contains('here')) b.classList.add('met');
  }
}
