// 主导航：对弈 / 题目 / 棋谱 / 我的。
// 手机上是底部标签栏：一条纸边，顶上是线装书的文武线（一粗一细），当前那一格的粗线染成朱砂，
// 换标签时这段朱砂沿着线滑过去；当前标签的图标"落墨"（棋子、靶心、纸页填实）。
// 今天的每日一题还没做，"题目"上点一个朱砂点。
// 电脑宽度（≥768）变成左侧的竖排导航，顶上加印章。

import { h } from './dom.ts';
import { t } from '../i18n.ts';
import { dailyDone } from '../store/puzzles.ts';
import type { Navigate } from '../modes/types.ts';

// 导航自己的图标：和 icons.ts 同一支笔（24 格、线宽 1.6），标 class="ink" 的部分在当前标签里填实
const svg = (body: string) =>
  `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const TAB_ICONS = {
  play: svg('<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/><circle class="ink" cx="15" cy="9" r="2.9"/>'),
  puzzles: svg('<circle cx="12" cy="12" r="8.5"/><circle class="ink" cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
  records: svg('<path class="ink-soft" d="M5 3h11l3 3v15H5z"/><path d="M9 9h6M9 13h6M9 17h3"/>'),
  me: svg('<circle class="ink" cx="12" cy="8" r="4"/><path class="ink-soft" d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
} as const;

export type Tab = 'play' | 'puzzles' | 'records' | 'me';

export function tabBar(active: Tab | null, nav: Navigate): HTMLElement {
  const item = (tab: Tab, path: string, ic: keyof typeof TAB_ICONS, label: string, dot = false) => {
    const glyph = h('span', { class: 'ic' });
    glyph.innerHTML = TAB_ICONS[ic];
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
      glyph,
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
    item('puzzles', '/puzzles', 'puzzles', t('tabPuzzles'), dailyNew),
    item('records', '/records', 'records', t('tabRecords')),
    item('me', '/me', 'me', t('tabMe')),
  );
}
