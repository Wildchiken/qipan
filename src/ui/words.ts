// 切换语言的过渡：旧字淡出，换成新字再淡入。只动字的颜色，画、棋盘、按钮的底都不闪。
// 换字的一瞬间位置会变的小东西（棋种旁的棋子等）从原来的地方滑过去。
// 淡到一半又点：不排队，按最后点的那种语言接着变。

const OUT = 110;
const IN = 240;
const GLIDE = '.games-mark, .pick .pst, .tab-dot, .tab.on .tab-mark';

let timer = 0;
let ins: Animation[] = [];

const word = /[\p{Script=Han}A-Za-z]/u;

/** 直接写着字的那些元素 */
function words(root: HTMLElement): HTMLElement[] {
  const seen = new Set<HTMLElement>();
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const e = walk.currentNode.parentElement;
    if (e instanceof HTMLElement && word.test(walk.currentNode.textContent ?? '') && e.getClientRects().length) seen.add(e);
  }
  return [...seen];
}

const spots = (root: HTMLElement) => GLIDE.split(', ').map((q) => root.querySelector(q)?.getBoundingClientRect());

/** root：现在这一页（换字时可能已经换了页，所以每次现取） */
export function swapWords(root: () => HTMLElement | null, apply: () => void): void {
  if (timer) return;
  const el = root();
  if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return apply();
  const outs = words(el).map((e) => e.animate([{ color: getComputedStyle(e).color }, { color: 'transparent' }], { duration: OUT, easing: 'linear', fill: 'forwards' }));
  ins.forEach((a) => a.cancel());
  timer = window.setTimeout(() => {
    timer = 0;
    const same = root() === el;
    const was = same ? spots(el) : [];
    apply();
    outs.forEach((a) => a.cancel());
    const now = root();
    if (!same || !now) return;
    ins = words(now).map((e) => e.animate([{ color: 'transparent' }, { color: getComputedStyle(e).color }], { duration: IN, easing: 'ease-out' }));
    GLIDE.split(', ').forEach((q, i) => {
      const e = now.querySelector(q);
      const a = was[i];
      if (!e || !a) return;
      const b = e.getBoundingClientRect();
      const [dx, dy] = [a.left - b.left, a.top - b.top];
      if (Math.hypot(dx, dy) > 0.5) e.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 380, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    });
  }, OUT);
}
