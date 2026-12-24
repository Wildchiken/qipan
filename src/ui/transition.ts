// 换页过渡。设计稿：docs/设计稿/转场原型.html
// 原则：棋盘是主角，换页时它从不消失，只是移动；别的东西围着它进出。
// - 不挡操作：新页面一挂上就能点，旧页面只是一张不接收点击的"残影"；再换页会让上一段立刻收尾。
// - 点了就动：不停帧、不等旧页走完；连点时上一段立刻让位，新的从朱砂此刻的位置接着走。
// - 点了当场开始动，但要看得见：主体 380ms 左右放完；只动 transform / opacity（都能交给合成线程，不重画）。
// - 系统要求减少动效时只淡入；浏览器不支持就直接换。

import { pictureOf } from './picture.ts';
import { endPull } from './pull.ts';

export const OUT = 'cubic-bezier(.2,.8,.2,1)';

// 弹簧：按物理模拟算出 linear() 曲线（Chrome 113+、Safari 17.2+），不支持就退回贝塞尔。
// stiffness 越大越快，damping 越大越不回弹；时长取弹簧停稳的时间。
interface Spring {
  easing: string;
  duration: number;
}
let linearOK: boolean | null = null;
function spring(stiffness: number, damping: number, fallback = OUT): Spring {
  let x = 0;
  let v = 0;
  const dt = 1 / 240;
  const pts: number[] = [0];
  let t = 0;
  let still = 0;
  while (t < 2) {
    const a = stiffness * (1 - x) - damping * v;
    v += a * dt;
    x += v * dt;
    t += dt;
    pts.push(x);
    if (Math.abs(1 - x) < 0.0015 && Math.abs(v) < 0.02) {
      if (++still > 12) break;
    } else still = 0;
  }
  const duration = Math.round(t * 1000);
  if (linearOK === null) linearOK = typeof CSS !== 'undefined' && CSS.supports('animation-timing-function', 'linear(0, 1)');
  if (!linearOK) return { easing: fallback, duration };
  const n = 48;
  const out: string[] = [];
  for (let i = 0; i <= n; i++) {
    const k = Math.round((i / n) * (pts.length - 1));
    out.push(i === n ? '1' : `${+pts[k].toFixed(4)} ${+((i / n) * 100).toFixed(1)}%`);
  }
  return { easing: `linear(${out.join(', ')})`, duration };
}
// 大棋盘搬动：几乎不回弹；小标、黑块：带一点回弹；内容进场：柔和
const MOVE = spring(230, 29, 'cubic-bezier(.65,0,.35,1)');
const SNAP = spring(520, 34, 'cubic-bezier(.25,1.15,.4,1)');
const SOFT = spring(200, 27);

export interface SwapInfo {
  from: string;
  to: string;
  back: boolean;
}

interface Run {
  anims: Animation[];
  done: (() => void)[];
  /** 晚些才开始的动画（一颗颗落下的子）最迟到什么时候结束，毫秒 */
  until: number;
  /** 动画已经开始放了（换页后第二帧起） */
  started: boolean;
  oldEl: HTMLElement;
  newEl: HTMLElement;
  /** 这一段换页的复制件、墨点、朱砂都放在这一层里，被打断时整层一起淡出 */
  layer: HTMLElement;
  /** 正在飞的那块棋盘（复制件），被打断时下一段从它现在的位置接着飞 */
  flyers: HTMLElement[];
  /** 正在滑的那道朱砂、那个黑块 */
  mark: HTMLElement | null;
  pill: HTMLElement | null;
  /** 为过渡暂时藏起来的元素和它原来的 opacity */
  hidden: Map<HTMLElement, string>;
  watch: MutationObserver | null;
}

interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
}

let active: Run | null = null;
/** 被下一次换页打断、正在淡出的过渡 */
const retiring = new Set<Run>();
let tap: { x: number; y: number; el: Element; at: number } | null = null;
const spec = new WeakMap<Animation, { kf: Keyframe[]; o: KeyframeAnimationOptions }>();

/** 记住最近一次点在哪：墨晕从那里洇开，也用来找"点的是哪一盘" */
export function trackTaps(): void {
  const note = (e: MouseEvent) => {
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return;
    // 键盘回车触发的 click 没有坐标，用元素中心
    if (e.type === 'click' && e.detail === 0) {
      const r = el.getBoundingClientRect();
      tap = { x: r.left + r.width / 2, y: r.top + r.height / 2, el, at: performance.now() };
    } else tap = { x: e.clientX, y: e.clientY, el, at: performance.now() };
  };
  document.addEventListener('pointerdown', note, true);
  document.addEventListener('click', note, true);
}

function recentTap() {
  return tap && performance.now() - tap.at < 1500 ? tap : null;
}

/** 有过渡正在放 */
export function busy(): boolean {
  return !!active;
}

function finish(run: Run): void {
  run.watch?.disconnect();
  run.watch = null;
  for (const a of run.anims) a.cancel();
  for (const [el, v] of run.hidden) el.style.opacity = v;
  run.hidden.clear();
  for (const f of run.done) f();
  run.done = [];
  run.layer.remove();
}

/** 正在进行的过渡（包括正在淡出的）立刻收尾 */
export function settle(): void {
  const run = active;
  active = null;
  for (const r of retiring) finish(r);
  retiring.clear();
  if (run) finish(run);
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const opacityOf = (el: Element) => Number(getComputedStyle(el).opacity) || 0;

/**
 * 被打断的过渡不跳到结尾：它的动画照常往下走，整体在 150ms 里淡出，
 * 新的过渡同时开始。淡完再收拾。
 */
function retire(run: Run, keepEl: HTMLElement): void {
  run.watch?.disconnect();
  run.watch = null;
  // 连点时最多只留一层在淡出：更早还没淡完的那层直接收掉，屏幕上不会叠好几层残影
  for (const r of [...retiring]) {
    retiring.delete(r);
    finish(r);
  }
  retiring.add(run);
  // 正在进场的那一页停在此刻的样子，只往下淡；不然它一边被淡出一边还在变亮，会闪一下
  for (const a of run.anims) {
    const tgt = (a.effect as KeyframeEffect | null)?.target;
    if (tgt && keepEl.contains(tgt) && a.playState === 'running') a.pause();
  }
  // 被打断就是"我已经知道要去哪了"：上一段的东西当场消失，不再淡出，屏幕上只留新的目标。
  // 只是看不见，还在原处：新的一段要从朱砂此刻的位置接着滑（markStart 读的就是它的位置）
  const fadeOut = (el: HTMLElement) => {
    el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' });
  };
  fadeOut(run.layer);
  // 上一段的残影页；上一段的新页面（keepEl）交给新的过渡当旧页面，由它来淡出
  if (run.oldEl !== keepEl && run.oldEl.isConnected) fadeOut(run.oldEl);
  setTimeout(() => {
    if (!retiring.delete(run)) return;
    // 新过渡把 keepEl 当旧页面钉住了，这里别把它的样式还原
    finish(run);
  }, 160);
}

/**
 * 换页：旧页面钉在原处当残影，新页面照常挂上并滚到位，然后按场景做过渡。
 * scroll 负责把新页面滚到该在的位置（前进到顶，后退回到原来的位置）。
 * 上一段过渡还没放完就又换页：上一段不跳到结尾，从当时的样子接着淡出，新页面照常进来。
 */
export function swap(app: HTMLElement, oldEl: HTMLElement | null, newEl: HTMLElement, info: SwapInfo, scroll: () => void): void {
  endPull();
  // 赢棋那一屏直接去复盘、去别的棋盘：先回到棋盘，再从棋盘过渡
  if (oldEl?.querySelector('.finale') && !newEl.matches('.page.home, .page.records')) {
    oldEl.querySelector('.finale')!.remove();
    oldEl.classList.remove('finishing');
  }
  const booted = document.documentElement.classList.contains('booted');
  // 手机上从屏幕边缘滑回上一页：Safari 已经自己滑过一遍了，再叠一层动画会显得卡、跳
  const swipedBack = info.back && !recentTap() && matchMedia('(pointer: coarse)').matches;
  if (!oldEl || !booted || swipedBack || typeof newEl.animate !== 'function' || !oldEl.isConnected || info.from === info.to) {
    settle();
    app.replaceChildren(newEl);
    scroll();
    return;
  }
  const prev = active;
  active = null;
  // 上一段的新页面就是这一段的旧页面：先把它的过渡收尾时要还原的东西交出来，别等淡出后把它恢复成"看得见"
  if (prev) retire(prev, oldEl);
  // 钉住旧页面：量好现在的位置，改成 fixed，不再占位置、不接收点击
  const r = oldEl.getBoundingClientRect();
  const keep = oldEl.getAttribute('style');
  Object.assign(oldEl.style, {
    position: 'fixed',
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    margin: '0',
    zIndex: '1',
    pointerEvents: 'none',
  });
  oldEl.setAttribute('aria-hidden', 'true');
  oldEl.inert = true;
  oldEl.classList.add('tx-leaving');
  // 还在淡出的残影页留着，由它们自己那一段收拾
  for (const c of [...app.children]) if (c !== oldEl && !c.classList.contains('tx-leaving')) c.remove();
  app.append(newEl);
  scroll();

  const layer = document.createElement('div');
  layer.className = 'tx-layer';
  document.body.append(layer);
  const run: Run = { anims: [], done: [], until: 0, started: false, oldEl, newEl, layer, flyers: [], mark: null, pill: null, hidden: new Map(), watch: null };
  active = run;
  run.done.push(() => {
    oldEl.remove();
    oldEl.style.opacity = '';
    if (keep === null) oldEl.removeAttribute('style');
    else oldEl.setAttribute('style', keep);
    oldEl.classList.remove('tx-leaving');
  });

  try {
    if (reduced()) {
      if (prev) A(run, oldEl, [{ opacity: opacityOf(oldEl) }, { opacity: 0 }], { duration: 150, easing: 'linear' });
      A(run, newEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'linear' });
    } else if (prev) resume(run, prev, info);
    else scene(run, app, oldEl, newEl, info);
  } catch {
    // 过渡出错不能影响换页
  }
  // 棋盘飞行要先复制、排版两块棋盘，停两帧再一起开始，第一帧不卡；别的场景当场就动，不等
  arm(run, !prev && run.flyers.length > 0);
}

function arm(run: Run, hold: boolean): void {
  if (!run.anims.length) {
    if (active === run) settle();
    return;
  }
  watch(run);
  if (!hold) run.started = true;
  else {
    for (const a of run.anims) a.pause();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (active !== run) return;
        run.started = true;
        for (const a of run.anims) if (a.playState === 'paused') a.play();
      }),
    );
  }
  const t0 = performance.now();
  const end = Math.max(run.until, ...run.anims.map((a) => Number(a.effect?.getComputedTiming().endTime) || 0));
  // 兜底：页面被切到后台时动画帧会停，最多等这么久就直接收尾
  setTimeout(() => {
    if (active === run) settle();
  }, end + 450);
  // 动画都放完了（包括晚开始的、页面重画后接上的），收尾
  const check = () => {
    if (active !== run) return;
    const wait = t0 + run.until - performance.now();
    const left = run.anims.filter((a) => a.playState !== 'finished' && a.playState !== 'idle');
    if (wait > 0) setTimeout(check, wait);
    else if (left.length) Promise.all(left.map((a) => a.finished)).then(check, check);
    else settle();
  };
  Promise.all(run.anims.map((a) => a.finished)).then(check, check);
}

const tabPage = (el: HTMLElement) => el.matches('.page.home, .page.puzzles, .page.records, .page.me');

function A(run: Run, el: Element, kf: Keyframe[], o: { duration: number; delay?: number; easing?: string; fill?: FillMode }): Animation {
  const opts: KeyframeAnimationOptions = { duration: o.duration, delay: o.delay ?? 0, easing: o.easing ?? OUT, fill: o.fill ?? 'both' };
  const a = el.animate(kf, opts);
  spec.set(a, { kf, o: opts });
  run.anims.push(a);
  return a;
}

// ---------- 页面在过渡途中自己重画 ----------
// 有的页面挂上以后马上又画一遍（题库、棋谱读完了）。新换上的元素没有动画，会一下子全冒出来。
// 盯着两边页面：哪个正在动的元素被换掉了，就把同样的动画、同样的进度接到替换它的元素上。

function pathTo(root: Element, el: Element): number[] | null {
  const p: number[] = [];
  for (let e: Element = el; e !== root; ) {
    const up: Element | null = e.parentElement;
    if (!up) return null;
    p.unshift([...up.children].indexOf(e));
    e = up;
  }
  return p;
}

function follow(root: Element, p: number[]): Element | null {
  let e: Element | undefined = root;
  for (const i of p) e = e?.children[i];
  return e ?? null;
}

function pairs(removed: Element[], added: Element[]): [Element, Element][] {
  const out: [Element, Element][] = [];
  if (removed.length === added.length) {
    removed.forEach((r, i) => {
      if (r.tagName === added[i].tagName) out.push([r, added[i]]);
    });
    return out;
  }
  const used = new Set<Element>();
  for (const r of removed) {
    const n = added.find((a) => !used.has(a) && a.tagName === r.tagName && a.className === r.className);
    if (n) {
      used.add(n);
      out.push([r, n]);
    }
  }
  return out;
}

function watch(run: Run): void {
  const roots = [run.oldEl, run.newEl];
  const obs = new MutationObserver((records) => {
    if (active !== run) return;
    for (const rec of records) {
      const removed = [...rec.removedNodes].filter((n): n is Element => n instanceof Element);
      const added = [...rec.addedNodes].filter((n): n is Element => n instanceof Element);
      if (!added.length) continue;
      const matched = new Set<Element>();
      for (const [r, n] of pairs(removed, added)) {
        matched.add(n);
        for (const a of [...run.anims]) {
          const tgt = (a.effect as KeyframeEffect | null)?.target;
          const s = spec.get(a);
          if (!tgt || !s || !r.contains(tgt) || a.playState === 'idle') continue;
          const p = pathTo(r, tgt);
          const to = p && follow(n, p);
          if (!to || to.tagName !== tgt.tagName) continue;
          const b = to.animate(s.kf, s.o);
          spec.set(b, s);
          b.currentTime = a.currentTime;
          if (!run.started) b.pause();
          run.anims.push(b);
        }
        for (const [el, v] of [...run.hidden]) {
          if (!r.contains(el)) continue;
          const p = pathTo(r, el);
          const to = p && follow(n, p);
          if (to instanceof HTMLElement) hide(run, to);
          el.style.opacity = v;
          run.hidden.delete(el);
        }
      }
      // 新页面里新长出来、对不上号的一整块：跟着淡入；旧页面（正在离开）里新长出来的：不显示
      if (rec.target === run.newEl || rec.target === run.oldEl)
        for (const n of added) {
          if (n.classList.contains('finale') || matched.has(n) || !(n instanceof HTMLElement) || n.classList.contains('tabbar')) continue;
          if (rec.target === run.oldEl) hide(run, n);
          else {
            const a = A(run, n, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 60, easing: 'linear' });
            if (!run.started) a.pause();
          }
        }
    }
  });
  for (const r of roots) obs.observe(r, { childList: true, subtree: true });
  run.watch = obs;
}

// 用透明度藏：棋盘纸纹是 SVG 滤镜，visibility:hidden 时 Chrome 仍会画出一层
function hide(run: Run, el: HTMLElement): void {
  if (!run.hidden.has(el)) run.hidden.set(el, el.style.opacity);
  el.style.opacity = '0';
}

export function shown(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0';
}

function bar(el: HTMLElement): HTMLElement | null {
  const b = el.querySelector<HTMLElement>(':scope > .tabbar, :scope > * > .tabbar');
  return b && getComputedStyle(b).display !== 'none' ? b : null;
}

/**
 * 元素在样式表里自己的 transform（比如首页插画的 rotate(-3deg)）。
 * 页面整块滑进滑出时，位移要叠在它上面：直接写 'none' 会把它盖掉，插画滑动时是正的，放完才突然歪回去。
 */
function own(el: Element): string {
  const t = getComputedStyle(el).transform;
  return t && t !== 'none' ? t : '';
}

/** 位移叠在元素自己的 transform 上；move 为 'none' 时就是它自己的样子 */
function over(move: string, base: string): string {
  if (!base) return move;
  return move === 'none' ? base : `${move} ${base}`;
}

/** 页面里除了导航以外、看得见的直接子元素 */
export function parts(el: HTMLElement): HTMLElement[] {
  return [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('tabbar') && c.getClientRects().length > 0);
}

/** 从 root 走到 target，沿路所有"旁支"：也就是 target 以外的全部内容 */
export function around(root: HTMLElement, target: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  let node: Element = root;
  while (node !== target) {
    let next: Element | null = null;
    for (const c of node.children) {
      if (c.contains(target)) next = c;
      else if (c instanceof HTMLElement && !c.classList.contains('tabbar') && c.getClientRects().length > 0) out.push(c);
    }
    if (!next) break;
    node = next;
  }
  return out;
}

function rotation(el: Element): number {
  let a = 0;
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
    const t = getComputedStyle(e).transform;
    if (t && t !== 'none') {
      const m = new DOMMatrix(t);
      a += (Math.atan2(m.b, m.a) * 180) / Math.PI;
    }
  }
  return a;
}

function box(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: el.offsetWidth, h: el.offsetHeight, rot: rotation(el) };
}

function center(el: Element) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** 复制一份挂到 body 上，摆在 b 的位置（不带角度，角度由动画给） */
function clone(run: Run, el: HTMLElement, b: Box): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  c.classList.add('tx-fly');
  c.removeAttribute('id');
  Object.assign(c.style, {
    position: 'fixed',
    left: `${b.cx - b.w / 2}px`,
    top: `${b.cy - b.h / 2}px`,
    width: `${b.w}px`,
    height: `${b.h}px`,
    margin: '0',
    zIndex: '40',
    opacity: '1',
    pointerEvents: 'none',
  });
  run.layer.append(c);
  return c;
}

// ---------- 场景选择 ----------

function scene(run: Run, app: HTMLElement, oldEl: HTMLElement, newEl: HTMLElement, info: SwapInfo): void {
  // 同一页重画（再点一次当前标签）：直接换
  if (info.from === info.to) return;
  // 从山那一页进出：棋盘早就藏起来了，五颗子飞过去，别的淡入淡出
  if (oldEl.matches('.finishing') || newEl.matches('.finishing')) return peaks(run, oldEl, newEl, info);
  // 已经走近画里的一处：从那里进去，或者回到那里
  if (oldEl.matches(NEAR) || newEl.matches(NEAR)) return arrive(run, oldEl, newEl);
  // ⑥ 几个主页面之间：平移
  if (tabPage(oldEl) && tabPage(newEl)) return ink(run, oldEl, newEl, info);
  // ⓪ 首页 ⇄ 对局：棋盘从那颗子底下展开，回来时收回到子里
  if (oldEl.matches('.page.home') && newEl.querySelector('.game .board, .board-wrap .board')) return unfold(run, oldEl, newEl);
  if (newEl.matches('.page.home') && oldEl.querySelector('.board-wrap .board')) return foldBack(run, oldEl, newEl, info.from);
  // ①②③④ 棋盘跟着走
  const src = boardIn(oldEl, info.from, true);
  const dst = boardIn(newEl, info.from, false);
  if (src && dst && (src.matches('.board-wrap .board') || dst.matches('.board-wrap .board'))) return board(run, oldEl, newEl, src, dst);
  fade(run, oldEl, newEl, info.back);
}

/** 页面里那块"主角"棋盘。旧页面优先找刚点的那一盘，新页面优先找刚离开的那一盘 */
function boardIn(el: HTMLElement, from: string, isOld: boolean): HTMLElement | null {
  let mini: HTMLElement | null = null;
  if (isOld) {
    const row = recentTap()?.el.closest<HTMLElement>('.rec, .pz-card, .pz-ch, .pz-lv');
    if (row && el.contains(row)) mini = artOf(row);
  } else mini = seatOf(el, from);
  return [mini, el.querySelector<HTMLElement>('.board-wrap .board')].find((c): c is HTMLElement => shown(c)) ?? null;
}

/** 首页上，from 这一页是从哪处进去的：和电脑下是山上那颗子，别的是画里的那一处 */
function homeSeat(el: HTMLElement, from: string): HTMLElement | null {
  const at = el.matches('.in') ? '.spot.here' : /\/local$/.test(from) ? "[data-slot='local']" : /\/analyze$/.test(from) ? "[data-slot='lab']" : from.startsWith('/r/') ? "[data-slot='friend']" : '.ridge-stone';
  return el.querySelector<HTMLElement>(at);
}

/** 从 from 这一页回到列表：它是从哪一行、哪一格长出来的，就回到那里 */
export function seatOf(el: HTMLElement, from: string): HTMLElement | null {
  if (el.matches('.page.home')) return homeSeat(el, from);
  const path = decodeURIComponent(from).replace(/\/analysis$/, '');
  const row = [...el.querySelectorAll<HTMLAnchorElement>('a.rec, a.pz-card, a.pz-ch, a.pz-lv')].filter((a) => decodeURIComponent(a.getAttribute('href') ?? '') === path);
  // 同一道题既在"接着做"那一行、又在章节格子里：回格子
  const at = row.find((a) => a.matches('.pz-ch')) ?? row[0] ?? (/^\/puzzles\/(?!today|missed)/.test(path) ? el.querySelector<HTMLElement>('.pz-ch.cur') : null);
  return at ? artOf(at) : null;
}

const artOf = (row: HTMLElement): HTMLElement => row.querySelector<HTMLElement>('.rec-art, .pz-art') ?? row;

// ---------- ⓪ 首页 ⇄ 对局 ----------

/** 棋盘从 (x, y) 这一点展开（或收回到这一点）的圆 */
function iris(run: Run, el: HTMLElement, at: { x: number; y: number }, open: boolean): void {
  const r = el.getBoundingClientRect();
  const x = at.x - r.left;
  const y = at.y - r.top;
  const far = Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y)) + 24;
  const near = `circle(0px at ${x}px ${y}px)`;
  const full = `circle(${far}px at ${x}px ${y}px)`;
  A(run, el, [{ clipPath: open ? near : full }, { clipPath: open ? full : near }], open ? { duration: 460, easing: 'cubic-bezier(.3,.7,.2,1)' } : { duration: 260, easing: 'cubic-bezier(.5,0,.6,1)' });
}

/** 点一下开局时，山上那颗子飞到你的座位上；回首页时飞回去 */
function seat(run: Run, from: HTMLElement | null, to: HTMLElement | null): void {
  if (!from || !to || !shown(from) || !shown(to)) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const c = document.createElement('span');
  const white = to.matches('.st') ? to.classList.contains('w') : from.classList.contains('w');
  c.className = `st tx-stone ${white ? 'w' : 'b'}`;
  for (const k of ['--v', '--r']) c.style.setProperty(k, getComputedStyle(to).getPropertyValue(k));
  Object.assign(c.style, { left: `${b.left + b.width / 2}px`, top: `${b.top + b.height / 2}px`, width: `${b.width}px`, fontSize: `${b.width}px` });
  run.layer.append(c);
  hide(run, from);
  hide(run, to);
  const path: Keyframe[] = [{ transform: `translate(-50%, -50%) translate(${a.left + a.width / 2 - b.left - b.width / 2}px, ${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${a.width / b.width})` }, { transform: 'translate(-50%, -50%)' }];
  const go = { duration: MOVE.duration, easing: MOVE.easing };
  A(run, c, path, go);
  // 黑子升成月亮、月亮落回黑子：飞的途中慢慢变
  if (white !== from.classList.contains('w')) {
    const was = c.cloneNode() as HTMLElement;
    was.classList.toggle('w', !white);
    was.classList.toggle('b', white);
    run.layer.append(was);
    A(run, was, path, go);
    A(run, was, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, delay: 60, easing: 'linear' });
  }
}

function peaks(run: Run, oldEl: HTMLElement, newEl: HTMLElement, info: SwapInfo): void {
  const away = [...oldEl.querySelectorAll<HTMLElement>('.fin-stone')];
  const home = [...newEl.querySelectorAll<HTMLAnchorElement>('a.peak')].find((a) => a.getAttribute('href') === info.from);
  if (home) home.querySelectorAll<HTMLElement>('.st').forEach((s, i) => seat(run, away[i] ?? null, s));
  for (const p of parts(oldEl)) if (getComputedStyle(p).opacity !== '0') A(run, p, [{ opacity: 0 }], { duration: 150, easing: 'linear' });
  if (!newEl.matches('.finishing')) for (const p of parts(newEl)) A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 90, easing: 'linear' });
  bars(run, oldEl, newEl, 80);
}

function unfold(run: Run, oldEl: HTMLElement, newEl: HTMLElement): void {
  const stone = oldEl.querySelector<HTMLElement>('.ridge-stone');
  const dst = newEl.querySelector<HTMLElement>('.board-wrap .board')!;
  for (const p of around(oldEl, stone ?? oldEl)) A(run, p, [{ opacity: 0 }], { duration: 130, easing: 'linear' });
  if (stone) iris(run, dst, center(stone), true);
  const mid = center(dst);
  seat(run, stone, newEl.querySelector('.player.bottom .avatar'));
  for (const p of around(newEl, dst)) {
    const dy = Math.sign(center(p).y - mid.y) * 14;
    A(run, p, [{ opacity: 0, transform: over(`translateY(${dy}px)`, own(p)) }, { opacity: 1, transform: over('none', own(p)) }], { duration: SOFT.duration, delay: 110, easing: SOFT.easing });
  }
  bars(run, oldEl, newEl, 80);
}

function foldBack(run: Run, oldEl: HTMLElement, newEl: HTMLElement, from: string): void {
  const src = oldEl.querySelector<HTMLElement>('.board-wrap .board')!;
  const to = homeSeat(newEl, from);
  const stone = !!to?.matches('.ridge-stone');
  if (to && shown(src)) iris(run, src, center(to), false);
  for (const p of around(oldEl, src)) A(run, p, [{ opacity: 0 }], { duration: 130, easing: 'linear' });
  if (stone) seat(run, oldEl.querySelector('.player.bottom .avatar'), to);
  else if (to) A(run, to, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 60, easing: 'linear' });
  for (const p of around(newEl, to ?? newEl)) A(run, p, [{ opacity: 0 }, { opacity: getComputedStyle(p).opacity }], { duration: 260, delay: 110, easing: 'linear' });
  bars(run, oldEl, newEl, 80);
}

/** 首页走近了一处，或者匹配等待页：画都在跟前，别处早就隐去了，所以整页一起淡，不能一块块淡（会把隐去的又亮出来） */
const NEAR = '.page.home.in, .page.match';

function arrive(run: Run, oldEl: HTMLElement, newEl: HTMLElement): void {
  const was = oldEl.querySelector<HTMLElement>('.spot.here');
  // 同一幅画：首页走到船跟前 → 等待页，画不动，只换旁边的字；取消就从船跟前退回整幅画
  if (newEl.matches('.page.match') || (oldEl.matches('.page.match') && newEl.matches('.page.home'))) {
    const pic = pictureOf.get(newEl);
    if (was) {
      A(run, oldEl, [{ opacity: 0 }, { opacity: 0 }], { duration: 1 });
      const bobs = was.querySelectorAll('.bob');
      newEl.querySelectorAll('.spot.here .bob, [data-slot=water] .bob').forEach((b, i) => {
        const from = bobs[i]?.getAnimations()[0];
        const to = b.getAnimations()[0];
        if (from && to) to.currentTime = from.currentTime;
      });
    } else A(run, oldEl, [{ opacity: 0 }], { duration: 160, easing: 'linear' });
    if (newEl.matches('.page.home:not(.in)')) {
      pic?.come('match', true, true);
      pic?.leave();
      const b = bar(newEl);
      if (b) A(run, b, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 160, easing: 'linear' });
    } else for (const p of parts(newEl)) if (!was || p !== pic?.el) A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: was ? 40 : 60, easing: 'linear' });
    return;
  }
  const dst = newEl.querySelector<HTMLElement>('.board-wrap .board');
  const src = oldEl.querySelector<HTMLElement>('.board-wrap .board');
  if (was && dst) {
    A(run, oldEl, [{ opacity: 0 }], { duration: 200, easing: 'linear' });
    iris(run, dst, center(was.querySelector('.pic') ?? was), true);
    const mid = center(dst);
    for (const p of around(newEl, dst)) {
      const dy = Math.sign(center(p).y - mid.y) * 14;
      A(run, p, [{ opacity: 0, transform: over(`translateY(${dy}px)`, own(p)) }, { opacity: 1, transform: over('none', own(p)) }], { duration: SOFT.duration, delay: 110, easing: SOFT.easing });
    }
    return;
  }
  const here = newEl.querySelector<HTMLElement>('.spot.here');
  if (src && here && shown(src)) {
    iris(run, src, center(here), false);
    for (const p of around(oldEl, src)) A(run, p, [{ opacity: 0 }], { duration: 130, easing: 'linear' });
  } else A(run, oldEl, [{ opacity: 0 }], { duration: 140, easing: 'linear' });
  A(run, newEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 90, easing: 'linear' });
}

// ---------- 导航栏：两边都有就不动，只滑那一小道朱砂；只有一边有就滑进滑出 ----------

function bars(run: Run, oldEl: HTMLElement, newEl: HTMLElement, delay = 120, start?: DOMRect): void {
  const ob = bar(oldEl);
  const nb = bar(newEl);
  // 手机上导航在底下，电脑上在右上角
  const off = matchMedia('(min-width: 768px)').matches ? 'translateY(-100%)' : 'translateY(100%)';
  if (ob && nb) {
    ob.style.visibility = 'hidden';
    const from = ob.querySelector('.tab.on .tab-mark');
    const to = nb.querySelector<HTMLElement>('.tab.on .tab-mark');
    if (from && to) {
      const a = start ?? from.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) > 1) {
        const m = document.createElement('i');
        m.className = 'tx-mark';
        Object.assign(m.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
        run.layer.append(m);
        run.mark = m;
        hide(run, to);
        // 被打断时（start 有值）从朱砂此刻的位置直奔新标签，快、不回弹；平常带一点回弹
        const quick = !!start;
        A(run, m, [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], quick ? { duration: 220, easing: OUT } : { duration: SNAP.duration, easing: SNAP.easing });
      }
    }
  } else if (ob) A(run, ob, [{ transform: off }], { duration: 240, easing: 'cubic-bezier(.4,0,1,1)' });
  else if (nb) A(run, nb, [{ transform: off }, { transform: 'none' }], { duration: MOVE.duration, delay, easing: MOVE.easing });
}

// ---------- ①②③④ 棋盘移动 ----------

/** 一块棋盘最外圈格线此刻在屏幕上的位置和边长。大小两种棋盘留的边不一样宽，按格线对齐才不会重影 */
export function gridOf(el: Element): { cx: number; cy: number; w: number } {
  const svg = el.matches('.board') ? el.querySelector(':scope > svg') : el.querySelector('svg.mini-board');
  const r = (svg ?? el).getBoundingClientRect();
  // 没有棋盘的一格（题库的章节、"接着做"那一行）：棋盘就从格子里长出来
  if (!(svg instanceof SVGSVGElement)) {
    const w = Math.min(r.width, r.height);
    return { cx: r.width > r.height * 2 ? r.left + w / 2 : r.left + r.width / 2, cy: r.top + r.height / 2, w: w * 0.8 };
  }
  const span = svg.viewBox.baseVal.width;
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width * (1 - (el.matches('.board') ? 2.1 : 1.6) / span) };
}

/** 复制件里的子按此刻的深浅定住：终局时别的子是暗的，复制以后动画会从头再来 */
export function freeze(from: Element, to: Element): void {
  const a = from.querySelectorAll('.st');
  to.querySelectorAll<HTMLElement>('.st').forEach((st, i) => {
    if (a[i]) Object.assign(st.style, { opacity: getComputedStyle(a[i]).opacity, animation: 'none' });
  });
}

function board(run: Run, oldEl: HTMLElement, newEl: HTMLElement, src: HTMLElement, dst: HTMLElement, prev?: Run): void {
  // prev：上一段被打断了，src 是它正在飞的那块复制件；旧页面整体由 resume 淡出
  const cut = !!prev;
  const fromRow = !!src.closest('.rec-list, .page.puzzles');
  const toRow = !!dst.closest('.rec-list, .page.puzzles');
  const dur = MOVE.duration;

  const S = gridOf(src);
  const D = gridOf(dst);
  const a = clone(run, src, cut ? visualBox(src) : box(src));
  const b = clone(run, dst, box(dst));
  if (!cut) freeze(src, a);
  if (cut) {
    // 接手：上一段的复制件都不再显示，由这一块从同一个位置接着飞
    for (const f of prev.flyers) {
      for (const x of f.getAnimations()) x.cancel();
      f.style.opacity = '0';
    }
  } else hide(run, src);
  hide(run, dst);
  run.flyers.push(a, b);
  const frames = (el: HTMLElement): Keyframe[] => {
    el.style.transform = 'none';
    const g = gridOf(el);
    const to = (t: typeof g) => ({ transformOrigin: `${g.cx - el.getBoundingClientRect().left}px ${g.cy - el.getBoundingClientRect().top}px`, transform: `translate(${t.cx - g.cx}px, ${t.cy - g.cy}px) scale(${t.w / g.w})` });
    return [to(S), to(D)];
  };
  for (const c of [a, b]) {
    const kf = frames(c);
    c.style.willChange = 'transform, opacity';
    A(run, c, kf, { duration: dur, easing: MOVE.easing });
  }
  // 两块的格线始终重合：上面那块显出来以后，底下那块才撤掉，中途不会变淡、也没有重影。
  // 长大时一开始就换成大棋盘；缩小时快到了才换成小的
  const grow = D.w >= S.w;
  const at = cut || grow ? 0 : dst.querySelector('svg.mini-board') ? 150 : 230;
  A(run, b, [{ opacity: 0 }, { opacity: 1 }], { duration: 90, delay: at, easing: 'linear' });
  A(run, a, [{ opacity: 1 }, { opacity: 0 }], { duration: 40, delay: at + (a.querySelector('.st, circle') ? 90 : 20), easing: 'linear' });
  // 快停稳时真的那块在底下接上，复制件再撤：棋盘上的新变化马上看得见
  const land = Math.round(dur * 0.62);
  A(run, dst, [{ opacity: 0 }, { opacity: 1 }], { duration: 60, delay: land, easing: 'linear', fill: 'forwards' });
  A(run, b, [{ opacity: 1 }, { opacity: 0 }], { duration: 90, delay: land + 60, easing: 'linear', fill: 'forwards' });

  // 旧页面：列表里别的行让开；其它页面淡出
  const olds = cut ? [] : around(oldEl, src);
  const sc = center(src);
  for (const p of olds) {
    const c = center(p);
    const near = !fromRow || p.closest('.rec, .pz-card, .pz-ch, .pz-lv') === src.closest('.rec, .pz-card, .pz-ch, .pz-lv');
    const dy = near ? 0 : Math.sign(c.y - sc.y || 1) * (18 + Math.min(Math.abs(c.y - sc.y), 400) * 0.06);
    A(run, p, [{ opacity: 0, transform: over(`translateY(${dy}px)`, own(p)) }], { duration: 130, easing: 'cubic-bezier(.4,0,1,1)' });
  }
  // 棋盘所在的那一行、那张卡片本身（边框、底色）也退场：棋盘已经由复制件接手
  if (!cut) for (let e = src.parentElement; e && e !== oldEl; e = e.parentElement) if (!e.matches('.rec-list')) A(run, e, [{ opacity: 0 }], { duration: 130, easing: 'linear' });
  // 列表顶上那道粗线也跟着收/放
  const line = (el: HTMLElement, show: boolean, delay = 0) => {
    const list = el.closest<HTMLElement>('.rec-list');
    if (!list) return;
    const c = getComputedStyle(list).borderTopColor;
    A(run, list, show ? [{ borderTopColor: 'transparent' }, { borderTopColor: c }] : [{ borderTopColor: c }, { borderTopColor: 'transparent' }], { duration: 220, delay });
  };
  if (fromRow && !cut) line(src, false);

  // 新页面
  const news = around(newEl, dst);
  const dc = center(dst);
  if (toRow) {
    for (const p of news) {
      const c = center(p);
      const dist = Math.min(Math.abs(c.y - dc.y), 400);
      const b = own(p);
      A(run, p, [{ opacity: 0, transform: over(`translateY(${Math.sign(c.y - dc.y || 1) * (dist < 8 ? 0 : 14 + dist * 0.05)}px)`, b) }, { opacity: 1, transform: over('none', b) }], { duration: SOFT.duration, delay: 90 + dist * 0.12, easing: SOFT.easing });
    }
    line(dst, true, 120);
    // 棋盘所在那一行本身（底线）也跟着淡入，别一下子出现
    for (let e = dst.parentElement; e && e !== newEl; e = e.parentElement) if (!e.matches('.rec-list')) A(run, e, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 110, easing: 'linear' });
  } else {
    // 对局页的东西围着棋盘出场：上面的往上长，下面的往下长
    for (const p of news) {
      const c = center(p);
      const r = p.getBoundingClientRect();
      const side = r.left >= dc.x + D.w / 2 - 4;
      const dy = side ? 0 : Math.sign(dc.y - c.y) * 22;
      const dx = side ? -18 : 0;
      const dist = side ? 200 : Math.abs(c.y - dc.y);
      const b = own(p);
      A(run, p, [{ opacity: 0, transform: over(`translate(${dx}px, ${dy}px)`, b) }, { opacity: 1, transform: over('none', b) }], {
        duration: SOFT.duration,
        delay: 80 + Math.min(dist, 500) * 0.16,
        easing: SOFT.easing,
      });
    }
  }
  bars(run, oldEl, newEl, 80, markStart(prev));
}

// ---------- ⑥ 换标签：纸页按标签的方向平移 ----------

const tabIndex = (path: string) => (path.startsWith('/puzzles') ? 1 : path.startsWith('/records') ? 2 : path.startsWith('/me') ? 3 : 0);

function ink(run: Run, oldEl: HTMLElement, newEl: HTMLElement, info: SwapInfo, prev?: Run): void {
  bars(run, oldEl, newEl, 120, markStart(prev));
  const d = Math.sign(tabIndex(info.to) - tabIndex(info.from)) || 1;
  const shift = (px: number) => `translateX(${px}px)`;
  // 先送走旧页，再迎新页：两页的字不叠在一起（被打断时旧页整体由 resume 淡出）
  // 点下去当场开始：旧页 120ms 退开，新页同时从 36px 外滑进来（不等旧页走完），各块依次轻轻错开。
  // 幅度和时长要让人看得见在动；打断时新的一段直接接管，不用等它放完
  if (prev) {
    // 连点：新页当场整页可见，只轻轻一推（12px、180ms），不错开、不淡入、不加墨晕
    for (const p of parts(newEl)) {
      const b = own(p);
      A(run, p, [{ transform: over(shift(12 * d), b) }, { transform: over('none', b) }], { duration: 180, easing: OUT });
    }
    return;
  }
  // 同一颗子从这一段画走到那一段
  seat(run, oldEl.querySelector('.wander'), newEl.querySelector('.wander'));
  for (const p of parts(oldEl)) A(run, p, [{ opacity: 0, transform: over(shift(-16 * d), own(p)) }], { duration: 120, easing: 'cubic-bezier(.4,0,1,1)' });
  parts(newEl).forEach((p, i) => {
    const delay = Math.min(i, 4) * 22;
    const b = own(p);
    A(run, p, [{ transform: over(shift(36 * d), b) }, { transform: over('none', b) }], { duration: 380, delay, easing: OUT });
    A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 40 + delay, easing: 'linear' });
  });
}

// ---------- 其它：前进时旧页往左淡出、新页从右边来；后退反过来 ----------

function fade(run: Run, oldEl: HTMLElement, newEl: HTMLElement, back: boolean, prev?: Run): void {
  const d = back ? -1 : 1;
  // 旧页 120ms 退开，新页当场开始滑进来：点了就有反应，又看得出是从哪边来的
  if (!prev) for (const p of parts(oldEl)) A(run, p, [{ opacity: 0, transform: over(`translateX(${-16 * d}px)`, own(p)) }], { duration: 120, easing: 'cubic-bezier(.4,0,1,1)' });
  for (const p of parts(newEl)) {
    const b = own(p);
    if (prev) {
      // 连点：当场可见，只轻轻一推
      A(run, p, [{ transform: over(`translateX(${12 * d}px)`, b) }, { transform: over('none', b) }], { duration: 180, easing: OUT });
      continue;
    }
    A(run, p, [{ transform: over(`translateX(${36 * d}px)`, b) }, { transform: over('none', b) }], { duration: 380, easing: OUT });
    A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 40, easing: 'linear' });
  }
  bars(run, oldEl, newEl, 120, markStart(prev));
}

/** 上一段被打断时，那道朱砂现在在哪 */
function markStart(prev?: Run): DOMRect | undefined {
  return prev?.mark?.isConnected ? prev.mark.getBoundingClientRect() : undefined;
}

/** 元素现在在屏幕上的样子（含正在进行的位移、缩放、旋转） */
function visualBox(el: HTMLElement): Box {
  const r = el.getBoundingClientRect();
  const t = getComputedStyle(el).transform;
  const m = t && t !== 'none' ? new DOMMatrix(t) : new DOMMatrix();
  const k = Math.hypot(m.a, m.b) || 1;
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: el.offsetWidth * k, h: el.offsetHeight * k, rot: (Math.atan2(m.b, m.a) * 180) / Math.PI };
}

// ---------- 被打断：上一段还没放完就又换页 ----------
// 上一段不跳到结尾：它的东西整体淡出（retire），这一段的旧页面（就是上一段的新页面）也整体淡出，
// 新页面照常按场景进来。正在飞的棋盘、正在滑的朱砂和黑块，从它们此刻的位置接着走。

function resume(run: Run, prev: Run, info: SwapInfo): void {
  const { oldEl, newEl } = run;
  // 上一段的目的地页面当场撤掉：连点时屏幕上只有你最后点的那一页
  A(run, oldEl, [{ opacity: 0 }, { opacity: 0 }], { duration: 1 });
  if (info.from === info.to) return;
  if (tabPage(oldEl) && tabPage(newEl)) return ink(run, oldEl, newEl, info, prev);
  // 两块复制件叠着飞，后一块（目的地那块）在上面；它已经显出来就接它，否则接底下那块
  const vis = prev.flyers.filter((f) => f.isConnected && opacityOf(f) > 0.3);
  const fl = vis.filter((f) => opacityOf(f) > 0.5).pop() ?? vis.pop();
  const dst = boardIn(newEl, info.from, false);
  if (fl && dst) return board(run, oldEl, newEl, fl, dst, prev);
  fade(run, oldEl, newEl, info.back, prev);
}
