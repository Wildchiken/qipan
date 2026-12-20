// 首页的玩法列表：一行一种玩法。点这一行直接按现在的设置开始（副标题写着现在的设置，
// 比如"初级 · 执黑"）；要换设置点右边的"调整"，在原地展开，同一时间只开一行。
// 整页不重画：展开、收起、换一个选项都只动那一小块。高度当场到位，下面的行用位移滑过去
// （FLIP），只动 transform / opacity，连点也能从半路接着走。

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
  /** 行首的一小角棋盘（有就用它，不用序号）；设置变了跟着重画 */
  art?: () => HTMLElement;
}

const EASE = 'cubic-bezier(.25,.9,.3,1)';
const OPEN_MS = 300;

function reduced(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface Slot {
  item: ModeItem;
  row: HTMLElement;
  adjust: HTMLButtonElement | null;
  subEl: HTMLElement;
  artEl: HTMLElement | null;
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
      const artEl = item.art ? item.art() : null;
      const go = h(
        'button',
        { type: 'button', class: 'mode-go', 'data-mode': item.mode ?? item.id, on: { click: () => item.onGo() } },
        artEl ?? h('span', { class: 'mode-no', 'aria-hidden': 'true', text: item.no }),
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
      return { item, row, adjust, subEl, artEl, fold, inner };
    });
    this.el = h('section', { class: 'modes' }, ...this.slots.flatMap((s) => (s.fold ? [s.row, s.fold] : [s.row])));
    for (const s of this.slots) this.mark(s, s.item.id === open);
  }

  /** 设置变了：各行副标题跟着改（几种玩法可能共用一份设置） */
  refreshSubs(): void {
    for (const s of this.slots) {
      const text = s.item.sub();
      if (s.subEl.textContent !== text) s.subEl.textContent = text;
      if (s.artEl && s.item.art) {
        const next = s.item.art();
        if (next.innerHTML !== s.artEl.innerHTML) {
          s.artEl.replaceWith(next);
          s.artEl = next;
        }
      }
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
    this.flip(() => {
      if (prev) this.mark(prev, false);
      if (to) this.mark(to, true);
    }, to);
    if (to) this.reveal(to);
    this.onToggle?.(next);
  }

  /** 设置变了、面板里的项目要跟着变（比如换成同屏就不用选难度）：只重做这一块，下面的行滑过去 */
  refresh(id: string): void {
    const s = this.slots.find((x) => x.item.id === id);
    if (!s?.fold || !s.inner || this.open !== id) return;
    this.flip(() => s.inner!.replaceChildren(s.item.panel!()));
  }

  /**
   * 展开、收起都只排一次版：高度当场变到位，下面的行从它们此刻在屏幕上的位置用位移滑到新位置。
   * 只动 transform / opacity，交给合成线程，不会每一帧都重新排版；
   * 滑到一半又点了，就从那一半的位置接着滑，不跳回去。
   */
  private flip(change: () => void, opened?: Slot): void {
    if (reduced() || !this.el.isConnected) {
      change();
      return;
    }
    const after: HTMLElement[] = [];
    for (let e = this.el.nextElementSibling; e; e = e.nextElementSibling) if (e instanceof HTMLElement && !e.classList.contains('tabbar')) after.push(e);
    const els = [...this.el.children, ...after].filter((e): e is HTMLElement => e instanceof HTMLElement);
    const before = new Map<HTMLElement, number>();
    for (const e of els) if (!e.hidden) before.set(e, e.getBoundingClientRect().top);
    for (const e of els) for (const a of e.getAnimations()) if (a.id === 'flip') a.cancel();
    change();
    for (const e of els) {
      if (e.hidden) continue;
      const b = before.get(e);
      if (b === undefined) continue;
      const dy = b - e.getBoundingClientRect().top;
      if (Math.abs(dy) < 0.5) continue;
      const a = e.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: OPEN_MS, easing: EASE });
      a.id = 'flip';
    }
    // 刚打开的那一块：等下面的行让开一大半再显出来，不和滑过去的行叠在一起
    if (opened?.inner) {
      opened.inner.getAnimations().forEach((a) => a.cancel());
      opened.inner.animate({ opacity: [0, 1], transform: ['translateY(-6px)', 'none'] }, { duration: 220, delay: 70, easing: EASE, fill: 'backwards' });
    }
  }

  /** 展开后设置的底部会被底栏挡住：滚上来一点，让"开始"按钮露出来 */
  private reveal(s: Slot): void {
    const fold = s.fold!;
    window.setTimeout(() => {
      if (this.open !== s.item.id || !fold.isConnected) return;
      const bar = document.querySelector('.tabbar')?.getBoundingClientRect().top ?? innerHeight;
      const end = fold.offsetHeight + fold.getBoundingClientRect().top;
      const over = end + 16 - Math.min(bar, innerHeight);
      if (over > 0) scrollBy({ top: over, behavior: 'smooth' });
    }, 40);
  }
}
