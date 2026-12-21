// 图标：24 格、线宽 1.6、圆头，和棋线同一支"笔"。图标总配文字，不单独出现。

const wrap = (body: string, fill = 'none') =>
  `<svg width="24" height="24" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icons = {
  back: wrap('<path d="M15 5l-7 7 7 7"/>').replace('stroke-width="1.6"', 'stroke-width="1.8"'),
  more: '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  undo: wrap('<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>'),
  redo: wrap('<path d="m15 14 5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>'),
  own: wrap('<path d="M12 3v18"/><rect x="3" y="3" width="18" height="18" rx="1"/><path d="M6 7h3v3H6zM6 14h3v3H6z" fill="currentColor"/><path d="M15 7h3v3h-3zM15 14h3v3h-3z"/>'),
  hint: wrap('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z"/>'),
  resign: wrap('<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>'),
  draw: wrap('<path d="M5 9h14M5 15h14"/>'),
  list: wrap('<path d="M4 6h16M4 12h16M4 18h10"/>'),
  numbers: wrap('<circle cx="12" cy="12" r="8.5"/><path d="M10.5 9.5 12 8v8"/>'),
  pass: wrap('<path d="M9 6v12M15 6v12"/>'),
  newGame: wrap('<path d="M12 5v14M5 12h14"/>'),
  share: wrap('<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>'),
  arrow: wrap('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  first: wrap('<path d="M6 5v14"/><path d="M18 5l-7 7 7 7"/>'),
  prev: wrap('<path d="M15 5l-7 7 7 7"/>'),
  next: wrap('<path d="M9 5l7 7-7 7"/>'),
  last: wrap('<path d="M18 5v14"/><path d="M6 5l7 7-7 7"/>'),
  close: wrap('<path d="M6 6l12 12M18 6 6 18"/>'),
  play: wrap('<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/><circle cx="15" cy="9" r="2.4" fill="currentColor"/>'),
  puzzles: wrap('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
  records: wrap('<path d="M5 3h11l3 3v15H5z"/><path d="M9 9h6M9 13h6M9 17h3"/>'),
  me: wrap('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
  libs: wrap('<circle cx="12" cy="12" r="4.2" fill="currentColor"/><circle cx="12" cy="3.6" r="1.3"/><circle cx="12" cy="20.4" r="1.3"/><circle cx="3.6" cy="12" r="1.3"/><circle cx="20.4" cy="12" r="1.3"/>'),
  trash: wrap('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
} as const;

export type IconName = keyof typeof icons;

/** 把图标放进元素里（内容是本文件里的固定字符串，不含外部输入） */
export function icon(name: IconName): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'ic';
  span.innerHTML = icons[name];
  return span;
}
