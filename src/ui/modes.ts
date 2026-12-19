// 首页的玩法列表：一行一种玩法。点这一行直接按现在的设置开始（副标题写着现在的设置，
// 比如"初级 · 执黑"）；要换设置点右边的"调整"，在原地展开，同一时间只开一行。
// 整页不重画：展开、收起、换一个选项都只动那一小块，高度用动画过渡，
// 所以点的时候页面不会闪，下面的行是滑下去的，不是一下子跳下去的。

import { h } from './dom.ts';
import { t } from '../i18n.ts';

export interface ModeItem {
  id: string;
  /** 行首的序号：一、二、三、四 */
  no: string;
  title: string;
  /** 副标题：有设置的玩法写现在的设置，设置一变就跟着更新 */
  sub: () => string;
  /** 点"调整"展开的设置；没有就没有"调整" */
  panel?: () => HTMLElement;
  /** 点这一行：按现在的设置开始 */
  onGo: () => void;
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
  row: HTMLElement;
  adjust: HTMLButtonElement | null;
  subEl: HTMLElement;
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
      const subEl = h('span', { class: 'mode-sub', text: item.sub() });
      const go = h(
        'button',
        { type: 'button', class: 'mode-go', 'data-mode': item.mode ?? item.id, on: { click: () => item.onGo() } },
        h('span', { class: 'mode-no', 'aria-hidden': 'true', text: item.no }),
        h('span', { class: 'mode-text' }, h('span', { class: 'mode-title', text: item.title }), subEl),
        h('span', { class: 'chev', 'aria-hidden': 'true', text: '→' }),
      );
      let fold: HTMLElement | null = null;
      let inner: HTMLElement | null = null;
      let adjust: HTMLButtonElement | null = null;
      if (item.panel) {
        inner = h('div', { class: 'fold-in' });
        fold = h('div', { class: 'fold', id: `fold-${item.mode ?? item.id}` }, inner);
        adjust = h('button', {
          type: 'button',
          class: 'mode-adjust',
          'data-adjust': item.mode ?? item.id,
          'aria-expanded': 'false',
          'aria-controls': `fold-${item.mode ?? item.id}`,
          on: { click: () => this.toggle(item.id) },
        }) as HTMLButtonElement;
      }
      const row = h('div', { class: 'mode-row' }, go, adjust);
      return { item, row, adjust, subEl, fold, inner };
    });
    this.el = h('section', { class: 'modes' }, ...this.slots.flatMap((s) => (s.fold ? [s.row, s.fold] : [s.row])));
    for (const s of this.slots) this.mark(s, s.item.id === open);
  }

  /** 设置变了：各行副标题跟着改（几种玩法可能共用一份设置） */
  refreshSubs(): void {
    for (const s of this.slots) {
      const text = s.item.sub();
      if (s.subEl.textContent !== text) s.subEl.textContent = text;
    }
  }

  private label(s: Slot, on: boolean): void {
    if (!s.adjust) return;
    s.row.classList.toggle('open', on);
    s.adjust.setAttribute('aria-expanded', on ? 'true' : 'false');
    s.adjust.textContent = on ? t('modeDone') : t('modeAdjust');
  }

  private mark(s: Slot, on: boolean): void {
    if (!s.fold || !s.inner) return;
    this.label(s, on);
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
    this.label(s, false);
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
