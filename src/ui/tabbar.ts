// 主导航：对弈 / 题目 / 棋谱 / 我的。
// 手机上是底部标签栏；电脑宽度（≥1024）变成设计稿里左侧的竖排导航，顶上加印章。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { t } from '../i18n.ts';
import type { Navigate } from '../modes/types.ts';

export type Tab = 'play' | 'puzzles' | 'records' | 'me';

export function tabBar(active: Tab | null, nav: Navigate): HTMLElement {
  const item = (tab: Tab, path: string, ic: 'play' | 'puzzles' | 'records' | 'me', label: string) =>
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
      h('i', { class: 'tab-mark', 'aria-hidden': 'true' }),
      icon(ic),
      h('span', { text: label }),
    );
  return h(
    'nav',
    { class: 'tabbar', 'aria-label': t('mainNav') },
    h(
      'a',
      {
        href: '/',
        class: 'rail-seal',
        'aria-label': t('siteName'),
        on: {
          click: (e: MouseEvent) => {
            e.preventDefault();
            nav('/');
          },
        },
      },
      t('brandSeal'),
    ),
    item('play', '/', 'play', t('tabPlay')),
    item('puzzles', '/puzzles', 'puzzles', t('tabPuzzles')),
    item('records', '/records', 'records', t('tabRecords')),
    item('me', '/me', 'me', t('tabMe')),
  );
}
