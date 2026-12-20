// 换页过渡。设计稿：docs/设计稿/转场原型.html
// 原则：棋盘是主角，换页时它从不消失，只是移动；别的东西围着它进出。
// - 不挡操作：新页面一挂上就能点，旧页面只是一张不接收点击的"残影"；再换页会让上一段立刻收尾。
// - 点了就动：换标签当场换页、当场开始动，不等、不错开；连点时上一段立刻让位，新的从朱砂此刻的位置接着走。
// - 常用路径不超过约 300ms；只动 transform / opacity（都能交给合成线程，不重画）。
// - 系统要求减少动效时只淡入；浏览器不支持就直接换。

const OUT = 'cubic-bezier(.2,.8,.2,1)';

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
const isRail = () => matchMedia('(min-width: 768px)').matches;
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
  const fadeOut = (el: HTMLElement) => {
    const o = opacityOf(el);
    if (o > 0) el.animate([{ opacity: o }, { opacity: 0 }], { duration: 100, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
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
  const booted = document.documentElement.classList.contains('booted');
  // 手机上从屏幕边缘滑回上一页：Safari 已经自己滑过一遍了，再叠一层动画会显得卡、跳
  const swipedBack = info.back && !recentTap() && matchMedia('(pointer: coarse)').matches;
  if (!oldEl || !booted || swipedBack || typeof newEl.animate !== 'function' || !oldEl.isConnected || info.from === info.to) {
    settle();
    app.replaceChildren(newEl);
    scroll();
    return;
  }
  // 三个主标签之间（不含五子棋 ⇄ 围棋）：当场换页
  if (!reduced() && tabPage(oldEl) && tabPage(newEl) && !(oldEl.matches('.page.home') && newEl.matches('.page.home'))) {
    tabSwap(app, oldEl, newEl, info, scroll);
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

/**
 * 换标签：旧页当场撤掉，新页当场挂上，第一帧就看得见（从 0.25 的透明度起步，不是从空白起步），
 * 只轻轻平移 12px。连点时上一段直接收尾，朱砂从它此刻的位置滑向新标签，不会回到起点再走。
 */
function tabSwap(app: HTMLElement, oldEl: HTMLElement, newEl: HTMLElement, info: SwapInfo, scroll: () => void): void {
  const ob = bar(oldEl);
  const prevMark = active?.mark?.isConnected ? active.mark : null;
  const fromEl = prevMark ?? ob?.querySelector<HTMLElement>('.tab.on .tab-mark') ?? null;
  const from = fromEl ? fromEl.getBoundingClientRect() : null;
  settle();
  for (const c of [...app.children]) if (c !== newEl) c.remove();
  app.append(newEl);
  scroll();
  const layer = document.createElement('div');
  layer.className = 'tx-layer';
  document.body.append(layer);
  const run: Run = { anims: [], done: [], until: 0, started: true, oldEl: newEl, newEl, layer, flyers: [], mark: null, pill: null, hidden: new Map(), watch: null };
  active = run;
  try {
    const nb = bar(newEl);
    const to = nb?.querySelector<HTMLElement>('.tab.on .tab-mark');
    if (from && to) {
      const b = to.getBoundingClientRect();
      if (Math.abs(from.left - b.left) + Math.abs(from.top - b.top) > 1) {
        const m = document.createElement('i');
        m.className = 'tx-mark';
        Object.assign(m.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
        layer.append(m);
        run.mark = m;
        hide(run, to);
        A(run, m, [{ transform: `translate(${from.left - b.left}px, ${from.top - b.top}px) scaleX(${from.width / b.width})` }, { transform: 'none' }], { duration: SNAP.duration, easing: SNAP.easing });
      }
    }
    const d = Math.sign(tabIndex(info.to) - tabIndex(info.from)) || 1;
    const shift = (px: number) => (isRail() ? `translateY(${px}px)` : `translateX(${px}px)`);
    for (const p of parts(newEl)) {
      A(run, p, [{ transform: shift(12 * d) }, { transform: 'none' }], { duration: 240, easing: OUT });
      A(run, p, [{ opacity: 0.25 }, { opacity: 1 }], { duration: 140, easing: 'linear' });
    }
    const t = recentTap();
    if (t) {
      const R = Math.min(Math.max(innerWidth, innerHeight) * 0.9, 900);
      const dot = document.createElement('i');
      dot.className = 'tx-drop';
      Object.assign(dot.style, { left: `${t.x - R}px`, top: `${t.y - R}px`, width: `${R * 2}px`, height: `${R * 2}px` });
      layer.append(dot);
      A(run, dot, [{ transform: 'scale(.04)', opacity: 0.7 }, { transform: 'scale(1)', opacity: 0 }], { duration: 420, easing: 'cubic-bezier(.15,.7,.3,1)' });
    }
  } catch {
    // 过渡出错不能影响换页
  }
  arm(run, false);
}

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
          if (matched.has(n) || !(n instanceof HTMLElement) || n.classList.contains('tabbar')) continue;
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

/**
 * 棋子一颗颗落下：每颗到点再开始动画。全都一开始就挂上（哪怕有延迟），
 * Safari 会在第一帧给每颗子各建一层、各画一遍阴影，换页开头就卡一下。
 */
function drop(run: Run, stones: HTMLElement[], kf: Keyframe[], o: { duration: number; delay: number; step: number; easing?: string }): void {
  const timers: number[] = [];
  stones.forEach((st, i) => {
    hide(run, st);
    const start = () => {
      if (active !== run) return;
      const v = run.hidden.get(st);
      if (v === undefined) return;
      st.style.opacity = v;
      run.hidden.delete(st);
      A(run, st, kf, { duration: o.duration, easing: o.easing });
    };
    timers.push(window.setTimeout(start, o.delay + Math.min(i, 20) * o.step));
  });
  run.done.push(() => timers.forEach(clearTimeout));
  if (stones.length) run.until = Math.max(run.until, o.delay + Math.min(stones.length - 1, 20) * o.step + o.duration + 40);
}

// 用透明度藏：棋盘纸纹是 SVG 滤镜，visibility:hidden 时 Chrome 仍会画出一层
function hide(run: Run, el: HTMLElement): void {
  if (!run.hidden.has(el)) run.hidden.set(el, el.style.opacity);
  el.style.opacity = '0';
}

function shown(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0';
}

function bar(el: HTMLElement): HTMLElement | null {
  const b = el.querySelector<HTMLElement>(':scope > .tabbar, :scope > * > .tabbar');
  return b && getComputedStyle(b).display !== 'none' ? b : null;
}

/** 页面里除了导航以外、看得见的直接子元素 */
function parts(el: HTMLElement): HTMLElement[] {
  return [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.classList.contains('tabbar') && c.getClientRects().length > 0);
}

/** 从 root 走到 target，沿路所有"旁支"：也就是 target 以外的全部内容 */
function around(root: HTMLElement, target: Element): HTMLElement[] {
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
  // ⑤ 五子棋 ⇄ 围棋
  if (oldEl.matches('.page.home') && newEl.matches('.page.home') && info.from !== info.to) return kind(run, oldEl, newEl);
  // ⑥ 三个主页面之间：墨晕（平常走 tabSwap，这里只在少见的组合里兜底）
  if (tabPage(oldEl) && tabPage(newEl)) return ink(run, oldEl, newEl, info);
  // ①②③④ 棋盘跟着走
  const src = boardIn(oldEl, info.from, true);
  const dst = boardIn(newEl, info.from, false);
  if (src && dst && (src.matches('.board-wrap .board') || dst.matches('.board-wrap .board'))) return board(run, oldEl, newEl, src, dst);
  fade(run, oldEl, newEl, info.back);
}

/** 页面里那块"主角"棋盘。旧页面优先找刚点的那一盘，新页面优先找刚离开的那一盘 */
function boardIn(el: HTMLElement, from: string, isOld: boolean): HTMLElement | null {
  const cands: (Element | null)[] = [];
  if (isOld) {
    const t = recentTap();
    const row = t?.el.closest('.rec, .resume, .pz-card');
    if (row && el.contains(row)) cands.push(row.querySelector('.rec-art, .resume-art, .pz-art'));
  } else {
    // 从回放回到棋谱列表：找到那一行
    const id = from.match(/^\/records\/([^/]+)/)?.[1];
    if (id) {
      const want = decodeURIComponent(id);
      const row = [...el.querySelectorAll<HTMLAnchorElement>('a.rec')].find((a) => decodeURIComponent(a.getAttribute('href')?.slice(9) ?? '') === want);
      cands.push(row?.querySelector('.rec-art') ?? null);
    }
  }
  cands.push(el.querySelector('.board-wrap .board'), el.querySelector('.hero-art .board'));
  return (cands.find((c) => shown(c)) as HTMLElement | undefined) ?? null;
}

// ---------- 导航栏：两边都有就不动，只滑那一小道朱砂；只有一边有就滑进滑出 ----------

function bars(run: Run, oldEl: HTMLElement, newEl: HTMLElement, delay = 120, start?: DOMRect): void {
  const ob = bar(oldEl);
  const nb = bar(newEl);
  const off = isRail() ? 'translateX(-100%)' : 'translateY(100%)';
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
        A(run, m, [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: SNAP.duration, easing: SNAP.easing });
      }
    }
  } else if (ob) A(run, ob, [{ transform: off }], { duration: 240, easing: 'cubic-bezier(.4,0,1,1)' });
  else if (nb) A(run, nb, [{ transform: off }, { transform: 'none' }], { duration: MOVE.duration, delay, easing: MOVE.easing });
}

// ---------- ①②③④ 棋盘移动 ----------

function board(run: Run, oldEl: HTMLElement, newEl: HTMLElement, src: HTMLElement, dst: HTMLElement, prev?: Run): void {
  // prev：上一段被打断了，src 是它正在飞的那块复制件；旧页面整体由 resume 淡出
  const cut = !!prev;
  const fromHero = !!src.closest('.hero-art');
  const toHero = !!dst.closest('.hero-art');
  // 抽屉式让路只用在棋谱列表里；首页的"继续对局"卡片按普通内容处理
  const fromRow = !!src.closest('.rec-list .rec');
  const toRow = !!dst.closest('.rec-list .rec');
  const dur = MOVE.duration;

  const S = cut ? visualBox(src) : box(src);
  const D = box(dst);
  const a = clone(run, src, S);
  const b = clone(run, dst, D);
  if (cut) {
    // 接手：上一段的两块复制件都不再显示，由这一块从同一个位置接着飞
    for (const f of prev.flyers) {
      for (const x of f.getAnimations()) x.cancel();
      f.style.opacity = '0';
    }
    a.querySelectorAll<HTMLElement>('.st').forEach((st) => (st.style.opacity = ''));
  } else hide(run, src);
  hide(run, dst);
  run.flyers.push(a, b);
  const lerp = (x: number, y: number, p: number) => x + (y - x) * p;
  const tf = (B: Box, p: number, lift = 0, k = 1) =>
    `translate(${lerp(S.cx, D.cx, p) - B.cx}px, ${lerp(S.cy, D.cy, p) - B.cy + lift}px) scale(${(lerp(S.w, D.w, p) / B.w) * k}) rotate(${lerp(S.rot, D.rot, p)}deg)`;
  // 提起来一点、落下去：只在大棋盘落座时
  const frames = (B: Box): Keyframe[] => [{ transform: tf(B, 0) }, { transform: tf(B, 1) }];
  a.style.willChange = 'transform';
  b.style.willChange = 'transform, opacity';
  A(run, a, frames(S), { duration: dur, easing: MOVE.easing });
  A(run, b, frames(D), { duration: dur, easing: MOVE.easing });
  // 两份棋盘在飞到一半之前就换好（弹簧前 250ms 走完九成路）
  A(run, b, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 40, easing: 'linear' });

  // 首页插画上的装饰子被拂走；回到首页时棋盘上的子先散，再落下装饰子
  if (fromHero || toHero) {
    [...a.querySelectorAll<HTMLElement>('.st')].forEach((st, i) =>
      A(run, st, [{ opacity: 1, transform: 'translate(-50%, -50%)' }, { opacity: 0, transform: `translate(calc(-50% + ${4 + (i % 3) * 2}px), calc(-50% - ${3 + (i % 4)}px)) scale(.6)` }], {
        duration: 220,
        delay: (fromHero ? 140 : 0) + Math.min(i, 20) * 14,
      }),
    );
  }
  // 快落座时，复制件淡出、真棋盘淡入：复制件浮在所有东西上面，真棋盘可能压在标题、卡片底下，
  // 等收尾时再一下子换过来，标题的字会突然冒出来
  const land = Math.max(260, dur - 220);
  for (const c of [a, b]) A(run, c, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, delay: land, easing: 'linear', fill: 'forwards' });
  A(run, dst, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: land, easing: 'linear', fill: 'forwards' });
  // 回到首页：装饰子落在真棋盘上（复制件上先不放子）
  if (toHero) b.querySelectorAll<HTMLElement>('.st').forEach((st) => (st.style.opacity = '0'));
  if (toHero)
    drop(run, [...dst.querySelectorAll<HTMLElement>('.st')], [{ opacity: 0, transform: 'translate(-50%, -50%) translateY(-30%) scale(1.15)' }, { opacity: 1, transform: 'translate(-50%, -50%)' }], {
      duration: 260,
      delay: land,
      step: 30,
      easing: SNAP.easing,
    });

  // 旧页面：首页往后退、虚掉；列表里别的行像抽屉一样让开；其它页面淡出
  const olds = cut ? [] : around(oldEl, src);
  const sc = center(src);
  if (fromHero) {
    for (const p of olds)
      A(run, p, [{ opacity: 0, transform: 'scale(.97)' }], { duration: 140, easing: 'cubic-bezier(.4,0,1,1)' });
  } else if (fromRow) {
    for (const p of olds) {
      const c = center(p);
      const dist = Math.abs(c.y - sc.y);
      const near = p.closest('.rec, .resume') === src.closest('.rec, .resume');
      if (near) A(run, p, [{ opacity: 0 }], { duration: 100 });
      else {
        const dy = Math.sign(c.y - sc.y || 1) * (36 + Math.min(dist, 400) * 0.12);
        A(run, p, [{ transform: `translateY(${dy}px)` }], { duration: MOVE.duration, easing: MOVE.easing });
        A(run, p, [{ opacity: 0 }], { duration: 140, easing: 'linear' });
      }
    }
  } else for (const p of olds) A(run, p, [{ opacity: 0, transform: 'scale(.985)' }], { duration: 120, easing: 'cubic-bezier(.4,0,1,1)' });
  // 棋盘所在的那一行、那张卡片本身（边框、底色）也退场：棋盘已经由复制件接手
  if (!cut) for (let e = src.parentElement; e && e !== oldEl; e = e.parentElement) if (!e.classList.contains('rec-list')) A(run, e, [{ opacity: 0 }], { duration: 120, easing: 'linear' });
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
  if (toHero) {
    for (const p of news)
      A(run, p, [{ opacity: 0, transform: 'scale(.97)' }, { opacity: 1, transform: 'none' }], { duration: SOFT.duration, delay: 130, easing: SOFT.easing });
  } else if (toRow) {
    for (const p of news) {
      const c = center(p);
      const dist = Math.abs(c.y - dc.y);
      const near = p.closest('.rec, .resume') === dst.closest('.rec, .resume');
      if (near) A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 240 });
      else {
        const dy = Math.sign(c.y - dc.y || 1) * (36 + Math.min(dist, 400) * 0.12);
        A(run, p, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: MOVE.duration, delay: 60 + Math.min(dist, 400) * 0.05, easing: MOVE.easing });
        A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, delay: 120 + Math.min(dist, 400) * 0.05, easing: 'linear' });
      }
    }
    line(dst, true, 160);
    // 棋盘所在那一行本身（底线）也跟着淡入，别一下子出现
    for (let e = dst.parentElement; e && e !== newEl; e = e.parentElement)
      if (!e.classList.contains('rec-list')) A(run, e, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 200, easing: 'linear' });
  } else {
    // 对局页的东西围着棋盘出场：上面的往上长，下面的往下长
    for (const p of news) {
      const c = center(p);
      const r = p.getBoundingClientRect();
      const side = r.left >= dc.x + D.w / 2 - 4;
      const dy = side ? 0 : Math.sign(dc.y - c.y) * 22;
      const dx = side ? -18 : 0;
      const dist = side ? 200 : Math.abs(c.y - dc.y);
      A(run, p, [{ opacity: 0, transform: `translate(${dx}px, ${dy}px)` }, { opacity: 1, transform: 'none' }], {
        duration: SOFT.duration,
        delay: 120 + Math.min(dist, 500) * 0.2,
        easing: SOFT.easing,
      });
    }
  }
  bars(run, oldEl, newEl, 120, markStart(prev));
}

// ---------- ⑤ 换盘：黑块滑过去，标题、棋盘交叉淡化，新子落下 ----------

function kind(run: Run, oldEl: HTMLElement, newEl: HTMLElement, prev?: Run): void {
  // prev：上一段被打断了。旧页面整体由 resume 淡出，这里只管新页面；黑块从它现在的位置接着滑
  const cut = !!prev;
  const keep = '.hero-art, .home-top, .hero';
  if (!cut) for (const p of parts(oldEl)) if (!p.matches(keep)) A(run, p, [{ opacity: 1 }, { opacity: 0 }], { duration: 100, easing: 'linear' });
  parts(newEl)
    .filter((p) => !p.matches(keep))
    .forEach((p, i) => A(run, p, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 280, delay: 60 + Math.min(i, 5) * 20, easing: OUT }));

  // 顶栏不动，只让黑块滑过去
  const ot = oldEl.querySelector<HTMLElement>('.home-top');
  if (ot) ot.style.visibility = 'hidden';
  const sw = newEl.querySelector<HTMLElement>('.game-switch');
  const oldOn = oldEl.querySelector('.game-tab.on');
  const newOn = sw?.querySelector<HTMLElement>('.game-tab.on');
  if (sw && oldOn && newOn) {
    const a = prev?.pill?.isConnected ? prev.pill.getBoundingClientRect() : oldOn.getBoundingClientRect();
    const b = newOn.getBoundingClientRect();
    const host = sw.getBoundingClientRect();
    const pill = document.createElement('i');
    pill.className = 'tx-pill';
    Object.assign(pill.style, { left: `${b.left - host.left}px`, width: `${b.width}px` });
    sw.prepend(pill);
    run.pill = pill;
    // 黑块走过一半前，原来那格的字还是白的；过了一半换过来
    const other = [...sw.querySelectorAll<HTMLElement>('.game-tab')].find((x) => x !== newOn);
    sw.classList.add('tx-moving');
    other?.classList.add('tx-lit');
    newOn.classList.add('tx-dim');
    const swapText = () => {
      other?.classList.remove('tx-lit');
      newOn.classList.remove('tx-dim');
    };
    const timer = setTimeout(swapText, 170);
    run.done.push(() => {
      clearTimeout(timer);
      swapText();
      pill.remove();
      sw.classList.remove('tx-moving');
    });
    A(run, pill, [{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }], { duration: SNAP.duration, easing: SNAP.easing });
  }

  // 毛笔标题
  const ob = oldEl.querySelector('.brush');
  const nb = newEl.querySelector('.brush');
  // 只动位移和透明度：裁切（clip-path）每一帧都要重画，手机上会掉帧
  if (ob && !cut) A(run, ob, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(-14px)' }], { duration: 130, easing: 'cubic-bezier(.4,0,1,1)' });
  if (nb) A(run, nb, [{ opacity: 0, transform: 'translateX(16px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: 70, easing: OUT });
  const og = oldEl.querySelector('.tagline');
  const ng = newEl.querySelector('.tagline');
  if (og && !cut) A(run, og, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 120 });
  if (ng) A(run, ng, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, delay: 110 });

  // 棋盘：旧子散去，棋线像镜头推近/拉远一样合并成新路数，新子落下
  const oa = oldEl.querySelector<HTMLElement>('.hero-art .board');
  const na = newEl.querySelector<HTMLElement>('.hero-art .board');
  if (!oa || !na || !shown(na)) return;
  // 两个首页的插画大小、位置不一样（五子棋大、围棋小）：新棋盘从旧棋盘此刻的位置和大小移过去
  const O = visualBox(oa);
  const B = box(na);
  const s0 = O.w / B.w;
  const dx = O.cx - B.cx;
  const dy = O.cy - B.cy;
  // 新棋盘在倾斜的插画里：屏幕上的位移换到它自己的坐标里
  const th = (-B.rot * Math.PI) / 180;
  const lx = dx * Math.cos(th) - dy * Math.sin(th);
  const ly = dx * Math.sin(th) + dy * Math.cos(th);
  const moved = Math.abs(dx) + Math.abs(dy) > 1 || Math.abs(s0 - 1) > 0.01;
  if (moved) A(run, na, [{ transform: `translate(${lx}px, ${ly}px) scale(${s0})` }, { transform: 'none' }], { duration: MOVE.duration, easing: MOVE.easing });
  // 整块棋盘交叉淡化：旧棋盘的复制件跟着新棋盘一起移过去、淡出，新棋盘淡入，新子落下。
  // 不再缩放棋线：棋线在带纸纹滤镜的 SVG 里，缩放它每一帧都要重画整块棋盘
  if (cut || !shown(oa)) {
    A(run, na, [{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'linear' });
  } else {
    const a = clone(run, oa, B);
    a.classList.add('tx-ghost-board');
    a.style.transform = `rotate(${B.rot}deg)`;
    a.style.willChange = 'transform, opacity';
    if (moved) A(run, a, [{ transform: `translate(${dx}px, ${dy}px) scale(${s0}) rotate(${B.rot}deg)` }, { transform: `rotate(${B.rot}deg)` }], { duration: MOVE.duration, easing: MOVE.easing });
    A(run, a, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, delay: 40, easing: 'linear', fill: 'forwards' });
    hide(run, oa);
    a.querySelectorAll<HTMLElement>('.st').forEach((st, i) =>
      A(run, st, [{ opacity: 1, transform: 'translate(-50%, -50%)' }, { opacity: 0, transform: 'translate(-50%, -50%) scale(.5)' }], { duration: 160, delay: Math.min(i, 20) * 8, easing: 'ease-in' }),
    );
    A(run, na, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 40, easing: 'linear' });
  }
  drop(run, [...na.querySelectorAll<HTMLElement>('.layer.stones .st')], [{ opacity: 0, transform: 'translate(-50%, -50%) translateY(-30%) scale(1.15)' }, { opacity: 1, transform: 'translate(-50%, -50%)' }], {
    duration: 240,
    delay: 180,
    step: 30,
    easing: SNAP.easing,
  });
}

// ---------- ⑥ 换标签：纸页按标签的方向平移，点下去的地方洇开一滴淡墨 ----------
// 只动位移和透明度；那滴墨是预先画好的径向渐变，整块缩放、淡出，不重画。

const tabIndex = (path: string) => (path.startsWith('/puzzles') ? 1 : path.startsWith('/records') ? 2 : path.startsWith('/me') ? 3 : 0);

function ink(run: Run, oldEl: HTMLElement, newEl: HTMLElement, info: SwapInfo, prev?: Run): void {
  bars(run, oldEl, newEl, 120, markStart(prev));
  const d = Math.sign(tabIndex(info.to) - tabIndex(info.from)) || 1;
  // 手机是横排标签：左右平移；电脑是竖排导航：上下平移
  const shift = (px: number) => (isRail() ? `translateY(${px}px)` : `translateX(${px}px)`);
  // 先送走旧页，再迎新页：两页的字不叠在一起（被打断时旧页整体由 resume 淡出）
  if (!prev) for (const p of parts(oldEl)) A(run, p, [{ opacity: 0, transform: shift(-20 * d) }], { duration: 110, easing: 'cubic-bezier(.4,0,1,1)' });
  parts(newEl).forEach((p, i) => {
    A(run, p, [{ transform: shift(40 * d) }, { transform: 'none' }], { duration: SOFT.duration, delay: 90 + Math.min(i, 6) * 16, easing: SOFT.easing });
    A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 90 + Math.min(i, 6) * 16, easing: 'linear' });
  });
  const t = recentTap();
  if (!t) return;
  const R = Math.min(Math.max(innerWidth, innerHeight) * 0.9, 900);
  const drop = document.createElement('i');
  drop.className = 'tx-drop';
  Object.assign(drop.style, { left: `${t.x - R}px`, top: `${t.y - R}px`, width: `${R * 2}px`, height: `${R * 2}px` });
  run.layer.append(drop);
  A(run, drop, [{ transform: 'scale(.04)', opacity: 0.9 }, { transform: 'scale(1)', opacity: 0 }], { duration: 560, easing: 'cubic-bezier(.15,.7,.3,1)' });
}

// ---------- 其它：前进时旧页往左淡出、新页从右边来；后退反过来 ----------

function fade(run: Run, oldEl: HTMLElement, newEl: HTMLElement, back: boolean, prev?: Run): void {
  const d = back ? -1 : 1;
  // 旧页 80ms 退开，新页 30ms 后就开始进：几乎当场有反应，两页的字也不会叠在一起
  if (!prev) for (const p of parts(oldEl)) A(run, p, [{ opacity: 0, transform: `translateX(${-12 * d}px)` }], { duration: 80, easing: 'cubic-bezier(.4,0,1,1)' });
  for (const p of parts(newEl)) {
    A(run, p, [{ transform: `translateX(${24 * d}px)` }, { transform: 'none' }], { duration: 280, delay: 30, easing: OUT });
    A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 140, delay: 30, easing: 'linear' });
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
  A(run, oldEl, [{ opacity: opacityOf(oldEl) }, { opacity: 0 }], { duration: 100, easing: 'cubic-bezier(.4,0,1,1)' });
  if (info.from === info.to) return;
  if (oldEl.matches('.page.home') && newEl.matches('.page.home')) return kind(run, oldEl, newEl, prev);
  if (tabPage(oldEl) && tabPage(newEl)) return ink(run, oldEl, newEl, info, prev);
  // 两块复制件叠着飞，后一块（目的地那块）在上面；它已经显出来就接它，否则接底下那块
  const vis = prev.flyers.filter((f) => f.isConnected && opacityOf(f) > 0.3);
  const fl = vis.filter((f) => opacityOf(f) > 0.5).pop() ?? vis.pop();
  const dst = boardIn(newEl, info.from, false);
  if (fl && dst) return board(run, oldEl, newEl, fl, dst, prev);
  fade(run, oldEl, newEl, info.back, prev);
}
