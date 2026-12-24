// 手指往右拖，页面跟着手指往回走：棋盘缩小、跟着手指，底下露出上一页；松手就飞回它原来的那一行、那颗子里。
// 没拖够、或者又往回推，就原样复原：这一页一直没有拆掉，正在下的棋、联机的房间都不会断。
// 只管手指。电脑上照常点返回。屏幕最左边那一条留给手机自己的返回手势。

import { leanPeak } from './peak.ts';
import { OUT, around, freeze, gridOf, parts, seatOf, settle, shown } from './transition.ts';
import type { Screen } from '../modes/types.ts';

export interface PullHost {
  app: HTMLElement;
  /** 把上一页建出来，先不算换过去；y 是它原来滚到的位置 */
  open(path: string): { screen: Screen; y: number };
  /** 真的换过去 */
  commit(path: string, screen: Screen): void;
  /** 不换了：地址、标题照旧 */
  cancel(screen: Screen): void;
}

interface Pull {
  old: HTMLElement;
  style: string | null;
  oldY: number;
  y: number;
  to: string;
  screen: Screen;
  layer: HTMLElement;
  /** 跟着手指走的那块棋盘；没有棋盘的页面整页往右移 */
  fly: HTMLElement | null;
  board: HTMLElement | null;
  home: { cx: number; cy: number; w: number };
  rest: Set<HTMLElement>;
  seat: HTMLElement | null;
  dx: number;
  dy: number;
  p: number;
  timer: number;
  anims: Animation[];
  /** 已经松手，正在落座（true）或复原（false） */
  going: boolean | null;
}

const EDGE = 24;
let pull: Pull | null = null;
let host: PullHost;

export const setPullHost = (h: PullHost): void => void (host = h);

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 从这里起手能不能往回拖：棋盘上正在下棋、能左右滑的条、弹出来的面板，都让给它们自己 */
function free(target: EventTarget | null, root: HTMLElement, board: boolean): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[role=dialog], .sheet-wrap, .sheet-scrim, input, textarea, select')) return false;
  if (document.querySelector('[aria-modal=true]')) return false;
  for (let e: Element | null = target; e && e !== root.parentElement; e = e.parentElement) {
    if (e.matches('.board')) {
      if (!board || e.matches('.playable')) return false;
      continue;
    }
    const css = getComputedStyle(e);
    if (css.touchAction === 'none') return false;
    if (e.scrollWidth > e.clientWidth + 2 && /auto|scroll/.test(css.overflowX)) return false;
  }
  return true;
}

export function bindPull(screen: Screen): void {
  const el = screen.el;
  let from: { x: number; y: number; id: number } | null = null;
  let on = false;
  let trace: { x: number; t: number }[] = [];
  let off = (): void => undefined;

  el.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length > 1) {
        from = null;
        if (on) release(false);
        on = false;
        return;
      }
      const t = e.touches[0];
      const ok = !!screen.back && !pull && t.clientX >= EDGE && !matchMedia('(prefers-reduced-motion: reduce)').matches && !el.classList.contains('tx-leaving') && free(e.target, el, !!screen.quiet);
      off();
      from = ok ? { x: t.clientX, y: t.clientY, id: t.identifier } : null;
      on = false;
      trace = [];
      if (!ok || !e.target) return;
      // 听手指按着的那个元素：页面自己重画（计时、匹配读秒）把它换掉以后，动作只会送到它身上，不再经过页面
      const target = e.target;
      target.addEventListener('touchmove', drag as EventListener, { passive: false });
      target.addEventListener('touchend', up as EventListener, { passive: false });
      target.addEventListener('touchcancel', lost as EventListener);
      off = () => {
        target.removeEventListener('touchmove', drag as EventListener);
        target.removeEventListener('touchend', up as EventListener);
        target.removeEventListener('touchcancel', lost as EventListener);
        off = () => undefined;
      };
    },
    { passive: true },
  );
  // 先占个位：浏览器在手指按下时就要知道这里可能会拦下滑动
  el.addEventListener('touchmove', () => undefined, { passive: false });
  const drag = (e: TouchEvent): void => {
    const t = [...e.touches].find((x) => x.identifier === from?.id);
    if (!from || !t) return;
    const dx = t.clientX - from.x;
    const dy = t.clientY - from.y;
    if (!on) {
      if (Math.hypot(dx, dy) < 6) return;
      // 一开始就定下来：往右拖是返回，别的方向照常滚动
      if (dx < Math.abs(dy) * 1.2 || !e.cancelable || !begin(screen)) return void (from = null);
      on = true;
      from.x = t.clientX;
      from.y = t.clientY;
    }
    e.preventDefault();
    trace.push({ x: t.clientX, t: performance.now() });
    if (trace.length > 6) trace.shift();
    move(t.clientX - from.x, t.clientY - from.y);
  };
  const end = (ok: boolean) => (e: TouchEvent) => {
    if ([...e.touches].some((x) => x.identifier === from?.id)) return;
    off();
    if (!on) return;
    on = false;
    from = null;
    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    const a = trace.find((x) => now - x.t < 90);
    const b = trace[trace.length - 1];
    const v = a && b && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0;
    release(ok && !!pull && (v > 0.35 || (pull.p > 0.3 && v > -0.15)));
  };
  const up = end(true);
  const lost = end(false);
}

function begin(screen: Screen): boolean {
  if (pull || !screen.back || !screen.el.isConnected) return false;
  settle();
  const old = screen.el;
  const r = old.getBoundingClientRect();
  const oldY = scrollY;
  const next = host.open(screen.back);
  const board = old.querySelector<HTMLElement>('.board-wrap .board');
  // 赢棋以后棋盘已经散了，只剩五颗子和山：整幅画一起跟着手指走
  const main = shown(board) && !old.querySelector('.finale') ? board : null;
  const layer = document.createElement('div');
  layer.className = 'tx-layer';
  const style = old.getAttribute('style');
  let fly: HTMLElement | null = null;
  let home = { cx: 0, cy: 0, w: 1 };
  if (main) {
    home = gridOf(main);
    const b = main.getBoundingClientRect();
    fly = main.cloneNode(true) as HTMLElement;
    freeze(main, fly);
    fly.classList.add('tx-fly');
    fly.classList.remove('playable');
    Object.assign(fly.style, { position: 'fixed', left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px`, margin: '0', transformOrigin: `${home.cx - b.left}px ${home.cy - b.top}px` });
    layer.append(fly);
  }
  Object.assign(old.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, margin: '0', zIndex: '1' });
  if (main) main.style.opacity = '0';
  next.screen.el.inert = true;
  next.screen.el.style.opacity = '0';
  host.app.append(next.screen.el);
  document.body.append(layer);
  scrollTo(0, next.y);
  pull = { old, style, oldY, y: next.y, to: screen.back, screen: next.screen, layer, fly, board: main, home, rest: new Set(), seat: null, dx: 0, dy: 0, p: 0, timer: 0, anims: [], going: null };
  move(0, 0);
  return true;
}

const lerp = (a: number, b: number, p: number) => a + (b - a) * p;

function move(dx: number, dy: number): void {
  const s = pull;
  if (!s || s.going !== null) return;
  // 往左推过头：只让一点点，不会跑到外面去
  s.dx = dx < 0 ? dx / 8 : dx;
  s.dy = dy;
  s.p = clamp(dx / (innerWidth * 0.62), 0, 1);
  if (s.fly) s.fly.style.transform = pose(s);
  // 拖的途中页面可能又画了一遍（对手应了一手、钟走了一秒），新换上的也要跟着
  // 赢棋画面里别的东西早就藏起来了，只动这幅画
  const end = s.old.querySelector<HTMLElement>('.finale');
  for (const e of s.fly && s.board ? around(s.old, s.board) : end ? [end] : parts(s.old)) s.rest.add(e);
  for (const e of s.rest) {
    e.style.transition = 'none';
    if (s.fly) e.style.opacity = String(clamp(1 - s.p / 0.26, 0, 1));
    else {
      e.style.translate = `${s.dx * 0.9}px 0`;
      e.style.opacity = String(clamp(1 - s.p / 0.3, 0, 1));
    }
  }
  // 上一页等这一页的字淡掉一半以后再出来，两页的字不叠在一起
  s.screen.el.style.opacity = String(clamp((s.p - 0.24) / 0.4, 0, 1));
  seat(s);
  leanPeak(s.p, s.screen.el.matches('.home:not(.in)'), s.fly ? 0 : s.dx * 0.9);
}

/** 棋盘此刻的样子：跟着手指，越拖越小 */
const pose = (s: Pull): string => `translate(${s.dx * 0.8}px, ${s.dy * 0.8 * Math.min(1, s.p * 4)}px) scale(${lerp(1, 0.46, s.p)})`;

/** 它要回去的那一格先空着，等它落进去（列表可能刚读完又画了一遍，每次都重新找） */
function seat(s: Pull): HTMLElement | null {
  if (!s.fly) return null;
  const now = seatOf(s.screen.el, location.pathname) ?? s.screen.el.querySelector<HTMLElement>('.board-wrap .board');
  if (now !== s.seat) {
    s.seat = now && shown(now) ? now : null;
    if (s.seat) s.seat.style.opacity = '0.001';
  }
  return s.seat;
}

function release(go: boolean): void {
  const s = pull;
  if (!s || s.going !== null) return;
  s.going = go;
  const run = (el: HTMLElement, to: Keyframe, ms: number, easing = OUT, delay = 0) => {
    const css = getComputedStyle(el);
    const a = el.animate([{ opacity: css.opacity, transform: css.transform, translate: css.translate }, to], { duration: ms, easing, delay, fill: 'both' });
    s.anims.push(a);
  };
  const next = s.screen.el;
  let ms = 260;
  if (!go) {
    if (s.fly) run(s.fly, { opacity: 1, transform: 'translate(0px, 0px) scale(1)' }, ms);
    for (const e of s.rest) run(e, { opacity: 1, translate: '0px 0px' }, ms);
    run(next, { opacity: 0 }, 140, 'linear');
    leanPeak(0, false, 0, ms);
  } else {
    ms = 340;
    // 旧页还在退场，别让它挡住点击
    s.old.inert = true;
    const to = seat(s);
    // 先换过去：地址、返回键、点击从这一刻起就都是上一页的
    host.commit(s.to, s.screen);
    next.inert = false;
    if (s.fly && to) {
      const g = gridOf(to);
      const same = !!to.querySelector('svg.mini-board') || to.matches('.board');
      run(s.fly, { transform: `translate(${g.cx - s.home.cx}px, ${g.cy - s.home.cy}px) scale(${g.w / s.home.w})` }, ms, 'cubic-bezier(.3,.9,.25,1)');
      // 落到子上、格子上：方的棋盘先收成一个圆
      if (!same) s.anims.push(s.fly.animate([{ clipPath: 'circle(76%)' }, { clipPath: 'circle(47%)' }], { duration: 130, fill: 'both', easing: 'ease-out' }));
      // 小棋盘在底下先显出来，大的再撤；落到子上、格子上的，快到了就化进去
      s.anims.push(to.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 80, delay: same ? 200 : 170, fill: 'both' }));
      s.anims.push(s.fly.animate([{ opacity: 1 }, { opacity: 0 }], { duration: same ? 60 : 130, delay: same ? 280 : 150, fill: 'both' }));
    } else if (s.fly) run(s.fly, { opacity: 0, transform: `translate(${innerWidth * 0.8}px, ${s.dy * 0.8}px) scale(.46)` }, 240, 'cubic-bezier(.3,.6,.6,1)');
    for (const e of s.rest) run(e, s.fly ? { opacity: 0 } : { opacity: 0, translate: `${innerWidth * 0.7}px 0px` }, s.fly ? 110 : 220, 'linear');
    run(next, { opacity: 1 }, 200, 'linear');
  }
  s.timer = window.setTimeout(endPull, ms + 20);
}

/** 收尾。又换页了、没拖完就被打断，也从这里立刻收拾干净 */
export function endPull(): void {
  const s = pull;
  if (!s) return;
  pull = null;
  clearTimeout(s.timer);
  for (const a of s.anims) a.cancel();
  s.layer.remove();
  if (s.seat) s.seat.style.opacity = '';
  const next = s.screen.el;
  next.style.opacity = '';
  next.inert = false;
  if (s.going) {
    leanPeak(1, next.matches('.home:not(.in)'));
    return s.old.remove();
  }
  for (const e of s.rest) {
    e.style.opacity = '';
    e.style.translate = '';
    e.style.transition = '';
  }
  if (s.board) s.board.style.opacity = '';
  if (s.style === null) s.old.removeAttribute('style');
  else s.old.setAttribute('style', s.style);
  next.remove();
  host.cancel(s.screen);
  scrollTo(0, s.oldY);
}
