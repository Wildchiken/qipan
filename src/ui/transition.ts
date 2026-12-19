// 换页过渡。设计稿：docs/设计稿/转场原型.html
// 原则：棋盘是主角，换页时它从不消失，只是移动；别的东西围着它进出。
// - 不挡操作：新页面一挂上就能点，旧页面只是一张不接收点击的"残影"；再换页会让上一段立刻收尾。
// - 常用路径不超过约 500ms；只动 transform / opacity（墨晕用遮罩半径）。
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

/**
 * 换页：旧页面钉在原处当残影，新页面照常挂上并滚到位，然后按场景做过渡。
 * scroll 负责把新页面滚到该在的位置（前进到顶，后退回到原来的位置）。
 */
export function swap(app: HTMLElement, oldEl: HTMLElement | null, newEl: HTMLElement, info: SwapInfo, scroll: () => void): void {
  settle();
  const booted = document.documentElement.classList.contains('booted');
  // 手机上从屏幕边缘滑回上一页：Safari 已经自己滑过一遍了，再叠一层动画会显得卡、跳
  const swipedBack = info.back && !recentTap() && matchMedia('(pointer: coarse)').matches;
  if (!oldEl || !booted || swipedBack || typeof newEl.animate !== 'function' || !oldEl.isConnected) {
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

  const run: Run = { anims: [], done: [], until: 0 };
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
  // 新页面先排版、画好（这一帧停在起始状态），下一帧再一起开始，第一帧就不会卡
  for (const a of run.anims) a.pause();
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (active === run) for (const a of run.anims) a.play();
    }),
  );
  // 兜底：页面被切到后台时动画帧会停，最多等这么久就直接收尾
  const t0 = performance.now();
  const end = Math.max(run.until, ...run.anims.map((a) => Number(a.effect?.getComputedTiming().endTime) || 0));
  setTimeout(() => {
    if (active === run) settle();
  }, end + 450);
  // 一开始就有的动画都放完了，再等晚开始的那些
  Promise.all(run.anims.map((a) => a.finished)).then(
    () => {
      const wait = t0 + run.until - performance.now();
      if (wait <= 0) {
        if (active === run) settle();
        return;
      }
      setTimeout(() => {
        if (active !== run) return;
        Promise.all(run.anims.map((a) => a.finished)).then(() => active === run && settle(), () => undefined);
      }, wait);
    },
    () => undefined,
  );
}

function A(run: Run, el: Element, kf: Keyframe[], o: { duration: number; delay?: number; easing?: string }): Animation {
  const a = el.animate(kf, { duration: o.duration, delay: o.delay ?? 0, easing: o.easing ?? OUT, fill: 'both' });
  run.anims.push(a);
  return a;
}

/**
 * 棋子一颗颗落下：每颗到点再开始动画。全都一开始就挂上（哪怕有延迟），
 * Safari 会在第一帧给每颗子各建一层、各画一遍阴影，换页开头就卡一下。
 */
function drop(run: Run, stones: HTMLElement[], kf: Keyframe[], o: { duration: number; delay: number; step: number; easing?: string }): void {
  const timers: number[] = [];
  stones.forEach((st, i) => {
    const v = st.style.opacity;
    st.style.opacity = '0';
    const start = () => {
      st.style.opacity = v;
      if (active === run) A(run, st, kf, { duration: o.duration, easing: o.easing });
    };
    timers.push(window.setTimeout(start, o.delay + Math.min(i, 20) * o.step));
    run.done.push(() => {
      st.style.opacity = v;
    });
  });
  run.done.push(() => timers.forEach(clearTimeout));
  if (stones.length) run.until = Math.max(run.until, o.delay + Math.min(stones.length - 1, 20) * o.step + o.duration + 40);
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
  const tabPage = (el: HTMLElement) => el.matches('.page.home, .page.puzzles, .page.records, .page.me');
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
        A(run, m, [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: SNAP.duration, easing: SNAP.easing });
      }
    }
  } else if (ob) A(run, ob, [{ transform: off }], { duration: 240, easing: 'cubic-bezier(.4,0,1,1)' });
  else if (nb) A(run, nb, [{ transform: off }, { transform: 'none' }], { duration: MOVE.duration, delay, easing: MOVE.easing });
}

// ---------- ①②③④ 棋盘移动 ----------

function board(run: Run, oldEl: HTMLElement, newEl: HTMLElement, src: HTMLElement, dst: HTMLElement): void {
  const fromHero = !!src.closest('.hero-art');
  const toHero = !!dst.closest('.hero-art');
  // 抽屉式让路只用在棋谱列表里；首页的"继续对局"卡片按普通内容处理
  const fromRow = !!src.closest('.rec-list .rec');
  const toRow = !!dst.closest('.rec-list .rec');
  const dur = MOVE.duration;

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
  if (toHero)
    drop(run, [...b.querySelectorAll<HTMLElement>('.st')], [{ opacity: 0, transform: 'translate(-50%, -50%) translateY(-30%) scale(1.15)' }, { opacity: 1, transform: 'translate(-50%, -50%)' }], {
      duration: 260,
      delay: 250,
      step: 30,
      easing: SNAP.easing,
    });

  // 旧页面：首页往后退、虚掉；列表里别的行像抽屉一样让开；其它页面淡出
  const olds = around(oldEl, src);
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
  for (let e = src.parentElement; e && e !== oldEl; e = e.parentElement) if (!e.classList.contains('rec-list')) A(run, e, [{ opacity: 0 }], { duration: 120, easing: 'linear' });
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
  bars(run, oldEl, newEl);
}

// ---------- ⑤ 换盘：同一块棋盘换路数，标题一笔抹去再写出来 ----------

const GRID = '.frame, .grid, .grid-edge, .star, .coords';

function kind(run: Run, oldEl: HTMLElement, newEl: HTMLElement): void {
  const keep = '.hero-art, .home-top, .hero';
  for (const p of parts(oldEl)) if (!p.matches(keep)) A(run, p, [{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'linear' });
  parts(newEl)
    .filter((p) => !p.matches(keep))
    .forEach((p, i) => A(run, p, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], { duration: SOFT.duration, delay: 200 + i * 35, easing: SOFT.easing }));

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
    A(run, pill, [{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }], { duration: SNAP.duration, easing: SNAP.easing });
  }

  // 毛笔标题
  const ob = oldEl.querySelector('.brush');
  const nb = newEl.querySelector('.brush');
  if (ob) A(run, ob, [{ clipPath: 'inset(0 0 0 0)', opacity: 1 }, { clipPath: 'inset(0 0 0 100%)', opacity: 0.4 }], { duration: 240, easing: 'ease-in' });
  if (nb) A(run, nb, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0 0 0)' }], { duration: 420, delay: 200, easing: 'cubic-bezier(.3,.1,.3,1)' });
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
    A(run, g, [{ transform: 'scale(1)', opacity: 1 }, { transform: `scale(${k})`, opacity: 0 }], { duration: MOVE.duration, delay: 100, easing: MOVE.easing }),
  );
  na.querySelectorAll<SVGElement>(GRID).forEach((g) =>
    A(run, g, [{ transform: `scale(${1 / k})`, opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: MOVE.duration, delay: 100, easing: MOVE.easing }),
  );
  drop(run, [...na.querySelectorAll<HTMLElement>('.layer.stones .st')], [{ opacity: 0, transform: 'translate(-50%, -50%) translateY(-30%) scale(1.15)' }, { opacity: 1, transform: 'translate(-50%, -50%)' }], {
    duration: 260,
    delay: 450,
    step: 45,
    easing: SNAP.easing,
  });
}

// ---------- ⑥ 换标签：纸页按标签的方向平移，点下去的地方洇开一滴淡墨 ----------
// 只动位移和透明度；那滴墨是预先画好的径向渐变，整块缩放、淡出，不重画。

const tabIndex = (path: string) => (path.startsWith('/puzzles') ? 1 : path.startsWith('/records') ? 2 : path.startsWith('/me') ? 3 : 0);

function ink(run: Run, oldEl: HTMLElement, newEl: HTMLElement, info: SwapInfo): void {
  bars(run, oldEl, newEl);
  const d = Math.sign(tabIndex(info.to) - tabIndex(info.from)) || 1;
  // 手机是横排标签：左右平移；电脑是竖排导航：上下平移
  const shift = (px: number) => (isRail() ? `translateY(${px}px)` : `translateX(${px}px)`);
  // 先送走旧页，再迎新页：两页的字不叠在一起
  for (const p of parts(oldEl)) A(run, p, [{ opacity: 0, transform: shift(-20 * d) }], { duration: 110, easing: 'cubic-bezier(.4,0,1,1)' });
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
  document.body.append(drop);
  run.done.push(() => drop.remove());
  A(run, drop, [{ transform: 'scale(.04)', opacity: 0.9 }, { transform: 'scale(1)', opacity: 0 }], { duration: 560, easing: 'cubic-bezier(.15,.7,.3,1)' });
}

// ---------- 其它：前进时旧页往左淡出、新页从右边来；后退反过来 ----------

function fade(run: Run, oldEl: HTMLElement, newEl: HTMLElement, back: boolean, barsDone = false): void {
  const d = back ? -1 : 1;
  for (const p of parts(oldEl)) A(run, p, [{ opacity: 0, transform: `translateX(${-16 * d}px)` }], { duration: 120, easing: 'cubic-bezier(.4,0,1,1)' });
  for (const p of parts(newEl)) {
    A(run, p, [{ transform: `translateX(${32 * d}px)` }, { transform: 'none' }], { duration: SOFT.duration, delay: 90, easing: SOFT.easing });
    A(run, p, [{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 90, easing: 'linear' });
  }
  if (!barsDone) bars(run, oldEl, newEl);
}
