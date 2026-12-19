// 换页过渡。设计稿：docs/设计稿/转场原型.html
// 原则：棋盘是主角，换页时它从不消失，只是移动；别的东西围着它进出。
// - 不挡操作：新页面一挂上就能点，旧页面只是一张不接收点击的"残影"；再换页会让上一段立刻收尾。
// - 常用路径不超过约 500ms；只动 transform / opacity（墨晕用遮罩半径）。
// - 系统要求减少动效时只淡入；浏览器不支持就直接换。

const OUT = 'cubic-bezier(.2,.8,.2,1)';
const INOUT = 'cubic-bezier(.65,0,.35,1)';
const SETTLE = 'cubic-bezier(.25,1.15,.4,1)';

export interface SwapInfo {
  from: string;
  to: string;
  back: boolean;
}

interface Run {
  anims: Animation[];
  done: (() => void)[];
}

interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rot: number;
}

let active: Run | null = null;
let tap: { x: number; y: number; el: Element; at: number } | null = null;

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

/** 正在进行的过渡立刻收尾 */
export function settle(): void {
  const run = active;
  if (!run) return;
  active = null;
  for (const a of run.anims) a.cancel();
  for (const f of run.done) f();
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const isRail = () => matchMedia('(min-width: 768px)').matches;

let inkReady: boolean | null = null;
function canInk(): boolean {
  if (inkReady !== null) return inkReady;
  inkReady = false;
  try {
    const maskOK = CSS.supports('mask-image', 'radial-gradient(#000, transparent)') || CSS.supports('-webkit-mask-image', 'radial-gradient(#000, transparent)');
    if (maskOK && 'registerProperty' in CSS) {
      CSS.registerProperty({ name: '--ink-r', syntax: '<length>', inherits: true, initialValue: '0px' });
      inkReady = true;
    }
  } catch {
    // 已经注册过（热更新）也算能用
    inkReady = CSS.supports('mask-image', 'radial-gradient(#000, transparent)') || CSS.supports('-webkit-mask-image', 'radial-gradient(#000, transparent)');
  }
  if (inkReady && !document.getElementById('tx-inkf')) {
    const defs = document.createElement('div');
    defs.setAttribute('aria-hidden', 'true');
    defs.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    defs.innerHTML =
      '<svg width="0" height="0"><filter id="tx-inkf" x="-20%" y="-20%" width="140%" height="140%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="3" seed="7"/><feDisplacementMap in="SourceGraphic" scale="26"/><feGaussianBlur stdDeviation="2.5"/></filter></svg>';
    document.body.append(defs);
  }
  return inkReady;
}

/**
 * 换页：旧页面钉在原处当残影，新页面照常挂上并滚到位，然后按场景做过渡。
 * scroll 负责把新页面滚到该在的位置（前进到顶，后退回到原来的位置）。
 */
export function swap(app: HTMLElement, oldEl: HTMLElement | null, newEl: HTMLElement, info: SwapInfo, scroll: () => void): void {
  settle();
  const booted = document.documentElement.classList.contains('booted');
  if (!oldEl || !booted || typeof newEl.animate !== 'function' || !oldEl.isConnected) {
    app.replaceChildren(newEl);
    scroll();
    return;
  }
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
  for (const c of [...app.children]) if (c !== oldEl) c.remove();
  app.append(newEl);
  scroll();

  const run: Run = { anims: [], done: [] };
  active = run;
  run.done.push(() => {
    oldEl.remove();
    if (keep === null) oldEl.removeAttribute('style');
    else oldEl.setAttribute('style', keep);
  });

  try {
    if (reduced()) A(run, newEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: 'linear' });
    else scene(run, app, oldEl, newEl, info);
  } catch {
    // 过渡出错不能影响换页
  }
  if (!run.anims.length) {
    settle();
    return;
  }
  // 兜底：页面被切到后台时动画帧会停，最多等这么久就直接收尾
  const end = Math.max(...run.anims.map((a) => Number(a.effect?.getComputedTiming().endTime) || 0));
  setTimeout(() => {
    if (active === run) settle();
  }, end + 400);
  Promise.all(run.anims.map((a) => a.finished)).then(
    () => {
      if (active === run) settle();
    },
    () => undefined,
  );
}

function A(run: Run, el: Element, kf: Keyframe[], o: { duration: number; delay?: number; easing?: string }): Animation {
  const a = el.animate(kf, { duration: o.duration, delay: o.delay ?? 0, easing: o.easing ?? OUT, fill: 'both' });
  run.anims.push(a);
  return a;
}

// 用透明度藏：棋盘纸纹是 SVG 滤镜，visibility:hidden 时 Chrome 仍会画出一层
function hide(run: Run, el: HTMLElement): void {
  const v = el.style.opacity;
  el.style.opacity = '0';
  run.done.push(() => {
    el.style.opacity = v;
  });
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
  document.body.append(c);
  run.done.push(() => c.remove());
  return c;
}

// ---------- 场景选择 ----------

function scene(run: Run, app: HTMLElement, oldEl: HTMLElement, newEl: HTMLElement, info: SwapInfo): void {
  // 同一页重画（再点一次当前标签）：直接换
  if (info.from === info.to) return;
  // ⑤ 五子棋 ⇄ 围棋
  if (oldEl.matches('.page.home') && newEl.matches('.page.home') && info.from !== info.to) return kind(run, oldEl, newEl);
  // ⑥ 三个主页面之间：墨晕
  const tabPage = (el: HTMLElement) => el.matches('.page.home, .page.records, .page.me');
  if (tabPage(oldEl) && tabPage(newEl)) return ink(run, app, oldEl, newEl);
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
    const row = t?.el.closest('.rec, .resume');
    if (row && el.contains(row)) cands.push(row.querySelector('.rec-art, .resume-art'));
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

function bars(run: Run, oldEl: HTMLElement, newEl: HTMLElement, delay = 120): void {
  const ob = bar(oldEl);
  const nb = bar(newEl);
  const off = isRail() ? 'translateX(-100%)' : 'translateY(100%)';
  if (ob && nb) {
    ob.style.visibility = 'hidden';
    const from = ob.querySelector('.tab.on .tab-mark');
    const to = nb.querySelector<HTMLElement>('.tab.on .tab-mark');
    if (from && to) {
      const a = from.getBoundingClientRect();
      const b = to.getBoundingClientRect();
      if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) > 1) {
        const m = document.createElement('i');
        m.className = 'tx-mark';
        Object.assign(m.style, { left: `${b.left}px`, top: `${b.top}px`, width: `${b.width}px`, height: `${b.height}px` });
        document.body.append(m);
        hide(run, to);
        run.done.push(() => m.remove());
        A(run, m, [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: 380, easing: SETTLE });
      }
    }
  } else if (ob) A(run, ob, [{ transform: 'none' }, { transform: off }], { duration: 280, easing: INOUT });
  else if (nb) A(run, nb, [{ transform: off }, { transform: 'none' }], { duration: 300, delay, easing: OUT });
}

// ---------- ①②③④ 棋盘移动 ----------

function board(run: Run, oldEl: HTMLElement, newEl: HTMLElement, src: HTMLElement, dst: HTMLElement): void {
  const fromHero = !!src.closest('.hero-art');
  const toHero = !!dst.closest('.hero-art');
  const fromRow = !!src.closest('.rec, .resume');
  const toRow = !!dst.closest('.rec, .resume');
  const entering = !dst.closest('.hero-art, .rec, .resume') && (fromHero || fromRow);
  const dur = entering ? (fromHero ? 520 : 480) : toHero ? 420 : toRow ? 400 : 440;

  const S = box(src);
  const D = box(dst);
  const a = clone(run, src, S);
  const b = clone(run, dst, D);
  hide(run, src);
  hide(run, dst);
  const lerp = (x: number, y: number, p: number) => x + (y - x) * p;
  const tf = (B: Box, p: number, lift = 0, k = 1) =>
    `translate(${lerp(S.cx, D.cx, p) - B.cx}px, ${lerp(S.cy, D.cy, p) - B.cy + lift}px) scale(${(lerp(S.w, D.w, p) / B.w) * k}) rotate(${lerp(S.rot, D.rot, p)}deg)`;
  // 提起来一点、落下去：只在大棋盘落座时
  const frames = (B: Box): Keyframe[] =>
    entering ? [{ transform: tf(B, 0) }, { transform: tf(B, 1, -6, 1.012), offset: 0.72 }, { transform: tf(B, 1) }] : [{ transform: tf(B, 0) }, { transform: tf(B, 1) }];
  A(run, a, frames(S), { duration: dur, easing: INOUT });
  A(run, b, frames(D), { duration: dur, easing: INOUT });
  A(run, b, [{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1, offset: 0.75 }, { opacity: 1 }], { duration: dur, easing: 'linear' });

  // 首页插画上的装饰子被拂走；回到首页时棋盘上的子先散，再落下装饰子
  if (fromHero || toHero) {
    [...a.querySelectorAll<HTMLElement>('.st')].forEach((st, i) =>
      A(run, st, [{ opacity: 1, transform: 'translate(-50%, -50%)' }, { opacity: 0, transform: `translate(calc(-50% + ${4 + (i % 3) * 2}px), calc(-50% - ${3 + (i % 4)}px)) scale(.6)` }], {
        duration: 220,
        delay: (fromHero ? 140 : 0) + Math.min(i, 20) * 14,
      }),
    );
  }
  if (toHero) {
    [...b.querySelectorAll<HTMLElement>('.st')].forEach((st, i) =>
      A(run, st, [{ opacity: 0, transform: 'translate(-50%, -50%) translateY(-30%) scale(1.15)' }, { opacity: 1, transform: 'translate(-50%, -50%)' }], {
        duration: 260,
        delay: dur * 0.55 + Math.min(i, 20) * 30,
        easing: SETTLE,
      }),
    );
  }

  // 旧页面：首页往后退、虚掉；列表里别的行像抽屉一样让开；其它页面淡出
  const olds = around(oldEl, src);
  const sc = center(src);
  if (fromHero) {
    for (const p of olds)
      A(run, p, [{ opacity: 1, transform: 'none', filter: 'blur(0)' }, { opacity: 0, transform: 'scale(.965) translateY(6px)', filter: 'blur(2px)' }], { duration: 260, easing: INOUT });
  } else if (fromRow) {
    for (const p of olds) {
      const c = center(p);
      const dist = Math.abs(c.y - sc.y);
      const near = p.closest('.rec, .resume') === src.closest('.rec, .resume');
      if (near) A(run, p, [{ opacity: 1 }, { opacity: 0 }], { duration: 120 });
      else {
        const dy = Math.sign(c.y - sc.y || 1) * (36 + Math.min(dist, 400) * 0.12);
        A(run, p, [{ transform: 'none', opacity: 1 }, { transform: `translateY(${dy}px)`, opacity: 0 }], { duration: 320, delay: Math.min(dist, 400) * 0.06, easing: INOUT });
      }
    }
  } else for (const p of olds) A(run, p, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'linear' });
  // 列表顶上那道粗线也跟着收/放
  const line = (el: HTMLElement, show: boolean, delay = 0) => {
    const list = el.closest<HTMLElement>('.rec-list');
    if (!list) return;
    const c = getComputedStyle(list).borderTopColor;
    A(run, list, show ? [{ borderTopColor: 'transparent' }, { borderTopColor: c }] : [{ borderTopColor: c }, { borderTopColor: 'transparent' }], { duration: 220, delay });
  };
  if (fromRow) line(src, false);

  // 新页面
  const news = around(newEl, dst);
  const dc = center(dst);
  if (toHero) {
    for (const p of news)
      A(run, p, [{ opacity: 0, transform: 'scale(.965) translateY(6px)', filter: 'blur(2px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }], { duration: 300, delay: 120 });
  } else if (toRow) {
    for (const p of news) {
      const c = center(p);
      const dist = Math.abs(c.y - dc.y);
      const near = p.closest('.rec, .resume') === dst.closest('.rec, .resume');
      if (near) A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: 260 });
      else {
        const dy = Math.sign(c.y - dc.y || 1) * (36 + Math.min(dist, 400) * 0.12);
        A(run, p, [{ transform: `translateY(${dy}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 340, delay: 60 + Math.min(dist, 400) * 0.06 });
      }
    }
    line(dst, true, 160);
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
        duration: 360,
        delay: (entering ? 120 : 60) + Math.min(dist, 500) * 0.4,
      });
    }
  }
  bars(run, oldEl, newEl);
}

// ---------- ⑤ 换盘：同一块棋盘换路数，标题一笔抹去再写出来 ----------

const GRID = '.frame, .grid, .grid-edge, .star, .coords';

function kind(run: Run, oldEl: HTMLElement, newEl: HTMLElement): void {
  const keep = '.hero-art, .home-top, .hero';
  for (const p of parts(oldEl)) if (!p.matches(keep)) A(run, p, [{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'linear' });
  parts(newEl)
    .filter((p) => !p.matches(keep))
    .forEach((p, i) => A(run, p, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 220 + i * 40 }));

  // 顶栏不动，只让黑块滑过去
  const ot = oldEl.querySelector<HTMLElement>('.home-top');
  if (ot) ot.style.visibility = 'hidden';
  const sw = newEl.querySelector<HTMLElement>('.game-switch');
  const oldOn = oldEl.querySelector('.game-tab.on');
  const newOn = sw?.querySelector<HTMLElement>('.game-tab.on');
  if (sw && oldOn && newOn) {
    const a = oldOn.getBoundingClientRect();
    const b = newOn.getBoundingClientRect();
    const host = sw.getBoundingClientRect();
    const pill = document.createElement('i');
    pill.className = 'tx-pill';
    Object.assign(pill.style, { left: `${b.left - host.left}px`, width: `${b.width}px` });
    sw.prepend(pill);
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
    A(run, pill, [{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }], { duration: 380, easing: SETTLE });
  }

  // 毛笔标题
  const ob = oldEl.querySelector('.brush');
  const nb = newEl.querySelector('.brush');
  if (ob) A(run, ob, [{ clipPath: 'inset(0 0 0 0)', filter: 'blur(0)' }, { clipPath: 'inset(0 0 0 100%)', filter: 'blur(1.5px)' }], { duration: 260, easing: 'ease-in' });
  if (nb) A(run, nb, [{ clipPath: 'inset(0 100% 0 0)', filter: 'blur(2px)' }, { clipPath: 'inset(0 0 0 0)', filter: 'blur(0)' }], { duration: 420, delay: 220 });
  const og = oldEl.querySelector('.tagline');
  const ng = newEl.querySelector('.tagline');
  if (og) A(run, og, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 200 });
  if (ng) A(run, ng, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 220, delay: 210 });

  // 棋盘：旧子散去，棋线像镜头推近/拉远一样合并成新路数，新子落下
  const oa = oldEl.querySelector<HTMLElement>('.hero-art .board');
  const na = newEl.querySelector<HTMLElement>('.hero-art .board');
  if (!oa || !na || !shown(oa) || !shown(na)) return;
  const span = (el: HTMLElement) => Number(el.style.getPropertyValue('--span')) || 16.1;
  const k = span(oa) / span(na);
  // 旧棋线叠在新棋盘的位置上（两个首页的插画位置可能略有不同）
  const B = box(na);
  const a = clone(run, oa, B);
  a.classList.add('tx-ghost-board');
  a.style.transform = `rotate(${B.rot}deg)`;
  hide(run, oa);
  na.classList.add('tx-clip');
  run.done.push(() => na.classList.remove('tx-clip'));
  // 以棋盘中心为原点缩放（SVG 坐标原点在左上角的交叉点）
  const pivot = (root: HTMLElement) => {
    const c = ((Number(root.dataset.size) || 15) - 1) / 2;
    root.querySelectorAll<SVGElement>(GRID).forEach((g) => {
      g.style.transformBox = 'view-box';
      g.style.transformOrigin = `${c}px ${c}px`;
    });
  };
  pivot(a);
  pivot(na);
  run.done.push(() =>
    na.querySelectorAll<SVGElement>(GRID).forEach((g) => {
      g.style.transformBox = '';
      g.style.transformOrigin = '';
    }),
  );
  a.querySelectorAll<HTMLElement>('.st').forEach((st, i) =>
    A(run, st, [{ opacity: 1, transform: 'translate(-50%, -50%)' }, { opacity: 0, transform: 'translate(-50%, -50%) scale(.4)' }], { duration: 200, delay: Math.min(i, 20) * 12, easing: 'ease-in' }),
  );
  a.querySelectorAll<SVGElement>(GRID).forEach((g) =>
    A(run, g, [{ transform: 'scale(1)', opacity: 1 }, { transform: `scale(${k})`, opacity: 0 }], { duration: 460, delay: 120, easing: INOUT }),
  );
  na.querySelectorAll<SVGElement>(GRID).forEach((g) =>
    A(run, g, [{ transform: `scale(${1 / k})`, opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 460, delay: 120, easing: INOUT }),
  );
  na.querySelectorAll<HTMLElement>('.layer.stones .st').forEach((st, i) =>
    A(run, st, [{ opacity: 0, transform: 'translate(-50%, -50%) translateY(-30%) scale(1.15)' }, { opacity: 1, transform: 'translate(-50%, -50%)' }], {
      duration: 260,
      delay: 420 + Math.min(i, 20) * 45,
      easing: SETTLE,
    }),
  );
}

// ---------- ⑥ 墨晕：新页面从点下去的地方洇开 ----------

function ink(run: Run, app: HTMLElement, oldEl: HTMLElement, newEl: HTMLElement): void {
  bars(run, oldEl, newEl);
  if (!canInk()) {
    fade(run, oldEl, newEl, false, true);
    return;
  }
  const nb = bar(newEl);
  const t = recentTap();
  let x = innerWidth / 2;
  let y = innerHeight / 2;
  if (t) ({ x, y } = t);
  else {
    const on = nb?.querySelector('.tab.on');
    if (on) ({ x, y } = center(on));
  }
  const R = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 40;
  const mask = (els: HTMLElement[], cls: string) => {
    for (const p of els) {
      const r = p.getBoundingClientRect();
      p.style.setProperty('--ix', `${x - r.left}px`);
      p.style.setProperty('--iy', `${y - r.top}px`);
      p.classList.add(cls);
      run.done.push(() => {
        p.classList.remove(cls);
        p.style.removeProperty('--ix');
        p.style.removeProperty('--iy');
      });
    }
  };
  const news = parts(newEl);
  mask(news, 'tx-ink-in');
  mask(parts(oldEl), 'tx-ink-out');
  const ease = 'cubic-bezier(.5,0,.2,1)';
  A(run, app, [{ '--ink-r': '0px' }, { '--ink-r': `${R}px` }], { duration: 420, easing: ease });
  for (const p of news) A(run, p, [{ transform: 'translateY(10px)' }, { transform: 'none' }], { duration: 420, delay: 60 });

  // 一圈被扰动的淡墨边跟着洇开
  const edge = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  edge.setAttribute('class', 'tx-ink-edge');
  edge.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
  edge.setAttribute('aria-hidden', 'true');
  const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  for (const [k, v] of Object.entries({ cx: x, cy: y, r: R - 14, fill: 'none', stroke: 'currentColor', 'stroke-width': 16, filter: 'url(#tx-inkf)' })) ring.setAttribute(k, String(v));
  ring.style.cssText = 'transform-box:fill-box;transform-origin:center';
  edge.append(ring);
  document.body.append(edge);
  run.done.push(() => edge.remove());
  A(run, ring, [{ transform: 'scale(.02)', opacity: 0.22 }, { transform: 'scale(1)', opacity: 0 }], { duration: 420, easing: ease });
}

// ---------- 其它：前进时旧页往左淡出、新页从右边来；后退反过来 ----------

function fade(run: Run, oldEl: HTMLElement, newEl: HTMLElement, back: boolean, barsDone = false): void {
  const d = back ? -1 : 1;
  for (const p of parts(oldEl)) A(run, p, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-12 * d}px)` }], { duration: 180, easing: 'ease-in' });
  for (const p of parts(newEl)) A(run, p, [{ opacity: 0, transform: `translateX(${16 * d}px)` }, { opacity: 1, transform: 'none' }], { duration: 280, delay: 60 });
  if (!barsDone) bars(run, oldEl, newEl);
}
