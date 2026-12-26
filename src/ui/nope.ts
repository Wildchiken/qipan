// 点到不能下的地方：棋盘轻轻一晃，上面说一句为什么。对局、复盘、AI 分析、题目、教程都用这一个。

import { h } from './dom.ts';
import { t } from '../i18n.ts';
import { settings } from '../store/settings.ts';
import { whyIllegal, type GoState } from '../go/rules.ts';

export function boardToast(wrap: HTMLElement, text: string): void {
  wrap.querySelector('.board-toast')?.remove();
  const el = h('span', { class: 'board-toast', role: 'status', text });
  wrap.append(el);
  setTimeout(() => el.remove(), 2200);
}

export function nope(wrap: HTMLElement, text: string): void {
  boardToast(wrap, text);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    wrap.classList.remove('nope');
    void wrap.offsetWidth;
    wrap.classList.add('nope');
  }
  if (settings().vibrate) navigator.vibrate?.([12, 40, 12]);
}

/** 围棋这个空点为什么不能下 */
export const goWhy = (s: GoState, idx: number): string => t(whyIllegal(s, idx) === 'ko' ? 'goKo' : 'goSuicide');
