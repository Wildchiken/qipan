// 能点的东西只有四种样子，全站一套：
//   一笔浓墨 = 这一页最该点的那一个（.stroke-btn，和首页"和电脑下"同一笔）
//   小图标配字 = 其他能做的事（.tools 里的 .tool；对局底栏的 .act 同理）
//   带箭头 = 去别的页面
//   方框 = 选项和确认
// 没有这些样子的字，就是不能点的字。
import { h } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import type { ActionDef } from './game-screen.ts';

const ICONS: Record<string, IconName> = {
  again: 'again',
  rematch: 'again',
  'call-friend': 'share',
  analysis: 'analysis',
  review: 'records',
  share: 'share',
  undo: 'undo',
  'match-again': 'people',
  play: 'play',
  home: 'home',
  delete: 'trash',
  'see-board': 'play',
  'see-mountain': 'mountain',
};

const base = (a: ActionDef, cls: string) => ({ type: 'button', class: cls, 'data-action': a.id, disabled: !!a.disabled, on: { click: () => a.onClick() } });

export function tool(a: ActionDef): HTMLButtonElement {
  return h('button', base(a, 'tool'), icon(a.icon ?? ICONS[a.id] ?? 'arrow'), h('span', { text: a.label }));
}

export function tools(list: ActionDef[]): HTMLElement {
  return h('div', { class: 'tools' }, ...list.map(tool));
}

/** 一局结束后能做的事：一笔浓墨，下面一排带图标的 */
export function deeds(list: ActionDef[]): HTMLElement {
  const main = list.find((a) => a.primary) ?? list[0];
  return h('div', { class: 'deeds' }, h('button', base(main, 'stroke-btn'), main.label), tools(list.filter((a) => a !== main)));
}
