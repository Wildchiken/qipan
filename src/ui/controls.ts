// 几处共用的小控件：分段选择，和"上次选的棋种"。

import { h } from './dom.ts';
import type { Navigate } from '../modes/types.ts';

export function store(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v));
  } catch {
    // 无所谓
  }
}

/**
 * 分段选择：点一下在原地换选中，黑块滑过去，不重画页面。
 * onPick 只管记下新值；要连带改别的地方（比如换规则要换一行设置）由调用方自己局部更新。
 */
export function segmented<T extends string | number>(
  label: string,
  name: string,
  options: { value: T; text: string }[],
  current: T,
  onPick: (v: T) => void,
): HTMLElement {
  const box = h('div', { class: `segmented ${name}` });
  const buttons = options.map((o) =>
    h('button', {
      type: 'button',
      class: o.value === current ? 'seg on' : 'seg',
      'aria-pressed': o.value === current ? 'true' : 'false',
      'data-value': String(o.value),
      text: o.text,
      on: {
        click: () => {
          if (!selectSeg(box, buttons[options.indexOf(o)])) return;
          onPick(o.value);
        },
      },
    }),
  );
  box.append(...buttons);
  return h('fieldset', { class: 'field' }, h('legend', { text: label }), box);
}

/** 分段选择里换选中（黑块滑过去）；点的就是已选中的返回 false */
export function selectSeg(box: HTMLElement, now: HTMLElement): boolean {
  const buttons = [...box.querySelectorAll<HTMLElement>('.seg')];
  const was = buttons.find((b) => b.classList.contains('on')) ?? null;
  if (was === now) return false;
  slideInk(box, was, now);
  for (const b of buttons) {
    const on = b === now;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  return true;
}

/** 选中的黑块从旧选项滑到新选项（滑的时候按钮自己的底色先不画） */
function slideInk(box: HTMLElement, from: HTMLElement | null, to: HTMLElement): void {
  if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches || !box.animate) return;
  // 连点：墨块还在滑，就从它此刻在屏幕上的位置接着滑向新的一格，不退回上一格再出发
  const old = box.querySelector<HTMLElement>('.seg-ink');
  const a = (old ?? from).getBoundingClientRect();
  old?.remove();
  const B = box.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const ink = h('span', { class: 'seg-ink', 'aria-hidden': 'true' });
  ink.style.left = `${b.left - B.left - box.clientLeft}px`;
  ink.style.width = `${b.width}px`;
  box.classList.add('sliding');
  box.prepend(ink);
  const anim = ink.animate(
    [{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }],
    { duration: 240, easing: 'cubic-bezier(.3,1.2,.45,1)' },
  );
  anim.onfinish = anim.oncancel = () => {
    if (!ink.isConnected) return;
    ink.remove();
    box.classList.remove('sliding');
  };
}

const LAST_GAME_KEY = 'qipan.lastGame';

/** 上次在首页选的棋种 */
export function lastGame(): 'gomoku' | 'go' {
  try {
    return localStorage.getItem(LAST_GAME_KEY) === 'go' ? 'go' : 'gomoku';
  } catch {
    return 'gomoku';
  }
}

/** 去某个棋种的首页，并记住这个选择 */
export function goHome(g: 'gomoku' | 'go', nav: Navigate): void {
  store(LAST_GAME_KEY, g);
  nav(g === 'go' ? '/go' : '/');
}
