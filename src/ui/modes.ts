// 首页的玩法列表：一行一种玩法，点开在原地展开设置，再点收起；同一时间只开一行。
// 整页不重画：展开、收起、换一个选项都只动那一小块，高度用动画过渡，
// 所以点的时候页面不会闪，下面的行是滑下去的，不是一下子跳下去的。

import { h } from './dom.ts';

export interface ModeItem {
  id: string;
  /** 行首的序号：一、二、三、四 */
  no: string;
  title: string;
  sub: string;
  /** 展开后的设置；没有就是点了直接开始（onGo） */
  panel?: () => HTMLElement;
  onGo?: () => void;
  /** data-mode 属性（测试和换页动画用） */
  mode?: string;
}

const EASE = 'cubic-bezier(.25,.9,.3,1)';
const OPEN_MS = 300;
const CLOSE_MS = 220;

function reduced(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface Slot {
  item: ModeItem;
  row: HTMLButtonElement;
  fold: HTMLElement | null;
  inner: HTMLElement | null;
}

export class ModeList {
  readonly el: HTMLElement;
  private readonly slots: Slot[];
  private open: string | null;

  constructor(
    items: ModeItem[],
    open: string | null,
    private readonly onToggle?: (open: string | null) => void,
  ) {
    this.open = open;
    this.slots = items.map((item) => {
      const row = h(
        'button',
        {
          type: 'button',
          class: 'mode-row',
          'data-mode': item.mode ?? item.id,
          on: { click: () => (item.panel ? this.toggle(item.id) : item.onGo?.()) },
        },
        h('span', { class: 'mode-no', 'aria-hidden': 'true', text: item.no }),
        h('span', { class: 'mode-text' }, h('span', { class: 'mode-title', text: item.title }), h('span', { class: 'mode-sub', text: item.sub })),
        h('span', { class: 'chev', 'aria-hidden': 'true', text: '→' }),
      ) as HTMLButtonElement;
      let fold: HTMLElement | null = null;
      let inner: HTMLElement | null = null;
      if (item.panel) {
        inner = h('div', { class: 'fold-in' });
        fold = h('div', { class: 'fold' }, inner);
        row.setAttribute('aria-expanded', 'false');
      }
      return { item, row, fold, inner };
    });
    this.el = h('section', { class: 'modes' }, ...this.slots.flatMap((s) => (s.fold ? [s.row, s.fold] : [s.row])));
    for (const s of this.slots) this.mark(s, s.item.id === open);
  }

  private mark(s: Slot, on: boolean): void {
    if (!s.fold || !s.inner) return;
    s.row.classList.toggle('open', on);
    s.row.setAttribute('aria-expanded', on ? 'true' : 'false');
    if (on) {
      // 每次打开都按现在的设置重新生成（几个玩法共用一份设置，比如棋盘大小）
      s.inner.replaceChildren(s.item.panel!());
      s.fold.hidden = false;
      s.fold.inert = false;
    } else {
      s.fold.hidden = true;
      s.fold.inert = true;
    }
  }

  toggle(id: string): void {
    const next = this.open === id ? null : id;
    const prev = this.slots.find((s) => s.item.id === this.open);
    const to = this.slots.find((s) => s.item.id === next);
    this.open = next;
    if (prev) this.close(prev);
    if (to) this.expand(to);
    this.onToggle?.(next);
  }

  /** 设置变了、面板里的项目要跟着变（比如换成同屏就不用选难度）：只重做这一块，高度过渡过去 */
  refresh(id: string): void {
    const s = this.slots.find((x) => x.item.id === id);
    if (!s?.fold || !s.inner || this.open !== id) return;
    const from = s.fold.getBoundingClientRect().height;
    s.inner.replaceChildren(s.item.panel!());
    if (reduced()) return;
    const to = s.fold.scrollHeight;
    if (Math.abs(to - from) < 1) return;
    s.fold.getAnimations().forEach((a) => a.cancel());
    s.fold.animate({ height: [`${from}px`, `${to}px`] }, { duration: 240, easing: EASE });
  }

  private expand(s: Slot): void {
    const fold = s.fold!;
    // 正在收起时又点开：从现在的高度接着往下展开
    const from = fold.hidden ? 0 : fold.getBoundingClientRect().height;
    fold.getAnimations().forEach((a) => a.cancel());
    s.inner!.getAnimations().forEach((a) => a.cancel());
    this.mark(s, true);
    if (reduced()) return;
    const to = fold.scrollHeight;
    fold.animate({ height: [`${from}px`, `${to}px`] }, { duration: OPEN_MS, easing: EASE });
    s.inner!.animate(
      { opacity: [from ? 1 : 0, 1], transform: [from ? 'none' : 'translateY(-6px)', 'none'] },
      { duration: OPEN_MS, easing: EASE },
    );
    // 展开后设置的底部会被底栏挡住：跟着展开一起滚上来一点，让"开始"按钮露出来（按展开完的高度算）
    window.setTimeout(() => {
      if (this.open !== s.item.id || !fold.isConnected) return;
      const bar = document.querySelector('.tabbar')?.getBoundingClientRect().top ?? innerHeight;
      const end = fold.getBoundingClientRect().top + to;
      const over = end + 16 - Math.min(bar, innerHeight);
      if (over > 0) scrollBy({ top: over, behavior: 'smooth' });
    }, 60);
  }

  private close(s: Slot): void {
    const fold = s.fold!;
    if (fold.hidden) return;
    const from = fold.getBoundingClientRect().height;
    fold.getAnimations().forEach((a) => a.cancel());
    s.row.classList.remove('open');
    s.row.setAttribute('aria-expanded', 'false');
    fold.inert = true;
    if (reduced() || from < 1) {
      this.mark(s, false);
      return;
    }
    s.inner!.animate({ opacity: [1, 0] }, { duration: CLOSE_MS * 0.7, easing: 'ease-out', fill: 'forwards' });
    const a = fold.animate({ height: [`${from}px`, '0px'] }, { duration: CLOSE_MS, easing: EASE, fill: 'forwards' });
    a.onfinish = () => {
      // 收起途中又被点开了就不管
      if (this.open === s.item.id) return;
      this.mark(s, false);
      a.cancel();
      s.inner!.getAnimations().forEach((x) => x.cancel());
    };
  }
}
