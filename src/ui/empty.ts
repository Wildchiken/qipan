// 统一的空状态 / 出错状态：一角棋盘、一颗孤零零的子、一圈淡墨，下面一句毛笔字和说明，再给一个能做的事。
// 用在：没有这个页面、棋谱链接打不开、棋谱不在本机、连不上服务器、还没有棋谱。

import { h } from './dom.ts';

export function inkScene(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 120 84');
  svg.setAttribute('class', 'ink-scene');
  svg.setAttribute('aria-hidden', 'true');
  let lines = '';
  for (let i = 0; i < 5; i++) lines += `M${20 + i * 20} 10V84M10 ${14 + i * 18}H120`;
  svg.innerHTML =
    `<circle cx="70" cy="48" r="30" class="ink-wash"/>` +
    `<path d="${lines}" class="ink-grid"/>` +
    `<circle cx="80" cy="50" r="8" class="ink-stone"/>` +
    `<circle cx="77.5" cy="47.5" r="2.4" class="ink-shine"/>`;
  return svg;
}

export interface EmptyAction {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

export function emptyState(o: { brush: string; text: string; actions?: EmptyAction[]; compact?: boolean }): HTMLElement {
  return h(
    'div',
    { class: o.compact ? 'empty-state compact' : 'empty-state', role: 'status' },
    inkScene(),
    h('p', { class: 'empty-brush', text: o.brush }),
    h('p', { class: 'muted', text: o.text }),
    o.actions?.length
      ? h(
          'div',
          { class: 'empty-actions' },
          ...o.actions.map((a) => h('button', { type: 'button', class: a.primary ? 'btn seal-btn' : 'btn line-btn', text: a.label, on: { click: a.onClick } })),
        )
      : null,
  );
}
