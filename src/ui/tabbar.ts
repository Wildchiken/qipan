// 底部主导航：对弈 / 棋谱 / 我的（题目在第四阶段加上）。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { t } from '../i18n.ts';
import type { Navigate } from '../modes/types.ts';

export type Tab = 'play' | 'records' | 'me';

export function tabBar(active: Tab, nav: Navigate): HTMLElement {
  const item = (tab: Tab, path: string, ic: 'play' | 'records' | 'me', label: string) =>
    h(
      'a',
      {
        href: path,
        class: tab === active ? 'tab on' : 'tab',
        'aria-current': tab === active ? 'page' : false,
        on: {
          click: (e: MouseEvent) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            nav(path);
          },
        },
      },
      icon(ic),
      h('span', { text: label }),
    );
  return h(
    'nav',
    { class: 'tabbar', 'aria-label': t('mainNav') },
    item('play', '/', 'play', t('tabPlay')),
    item('records', '/records', 'records', t('tabRecords')),
    item('me', '/me', 'me', t('tabMe')),
  );
}
