// 主导航：对弈 / 题目 / 棋谱 / 我的，只有字。手机上在屏幕底下，电脑上在右上角。
// 当前那一项字重一些，旁边一小道墨；换标签时这道墨滑过去。今天的每日一题还没做，"题目"旁边点一个墨点。

import { h } from './dom.ts';
import { t } from '../i18n.ts';
import { dailyDone } from '../store/puzzles.ts';
import type { Navigate } from '../modes/types.ts';

export type Tab = 'play' | 'puzzles' | 'records' | 'me';

export function tabBar(active: Tab | null, nav: Navigate): HTMLElement {
  const item = (tab: Tab, path: string, label: string, dot = false) => {
    return h(
      'a',
      {
        href: path,
        class: tab === active ? 'tab on' : 'tab',
        'aria-current': tab === active ? 'page' : false,
        'aria-label': dot ? `${label}（${t('tabDailyNew')}）` : false,
        on: {
          click: (e: MouseEvent) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            nav(path);
          },
        },
      },
      h('i', { class: 'tab-mark', 'aria-hidden': 'true' }),
      dot ? h('i', { class: 'tab-dot', 'aria-hidden': 'true' }) : null,
      h('span', { text: label }),
    );
  };
  let dailyNew = false;
  try {
    dailyNew = active !== 'puzzles' && !dailyDone();
  } catch {
    // 读不到存档就不点
  }
  return h(
    'nav',
    { class: 'tabbar', 'aria-label': t('mainNav') },
    item('play', '/', t('tabPlay')),
    item('puzzles', '/puzzles', t('tabPuzzles'), dailyNew),
    item('records', '/records', t('tabRecords')),
    item('me', '/me', t('tabMe')),
  );
}
