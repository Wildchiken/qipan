// 赢棋（或输棋）那一屏：连成的五颗子留在原地，棋盘散去，山从它们底下长出来。
// 只在这一页上刚下完时出现；"看棋盘"回到棋盘，结果和复盘都还在那里。

import { h } from './dom.ts';
import { t } from '../i18n.ts';
import { deeds } from './deeds.ts';
import type { ActionDef } from './game-screen.ts';
import { placeEnd, ridgeLine, ridgeOf, setPeak, showEnd, textBox, walkPeak } from './peak.ts';

export interface FinaleOptions {
  line: readonly number[];
  size: number;
  board: HTMLElement;
  title: string;
  sub: string;
  /** 本人输了：山淡一些 */
  lost: boolean;
  actions: ActionDef[];
  /** 按钮上面一句：对方想再来一局、对方走了 */
  note?: string;
  onClose: () => void;
  /** 从棋谱的群山里点开：五颗子从那座小山上飞过来 */
  from?: DOMRect[] | null;
  /** 一共几手 */
  total: number;
  /** 手指沿着山脊走到第几手 */
  onWalk: (n: number) => void;
  /** 停在第几手松了手 */
  onStay: (n: number) => void;
}

const WALKED = 'qipan.walked';
const NS = 'http://www.w3.org/2000/svg';

export class Finale {
  readonly el: HTMLElement;
  private readonly stones: HTMLElement[];
  private readonly five: number[];
  private readonly at = h('p', { class: 'fin-at', 'aria-hidden': 'true' });
  /** 走在山脊上的那颗子 */
  private readonly walker = h('span', { class: 'st b walker', 'aria-hidden': 'true' });
  private readonly svg = document.createElementNS(NS, 'svg');
  private ridge: [number, number][] = [];
  private readonly sub = h('p');
  private readonly note = h('p', { class: 'fin-note' });
  private readonly acts = h('div', { class: 'fin-acts' });
  private shown = '';

  constructor(private readonly o: FinaleOptions) {
    const { five } = ridgeOf(o.line, o.size);
    this.five = five;
    const src = five.map((i) => o.board.querySelector<HTMLElement>(`.stones .st[data-i="${i}"]`));
    this.stones = src.map((e) => h('span', { class: `st fin-stone ${e?.classList.contains('w') ? 'w' : 'b'}`, style: `--v:${e?.style.getPropertyValue('--v') || 0};--r:${e?.style.getPropertyValue('--r') || '0deg'}` }));
    this.svg.setAttribute('class', 'ridge-track');
    this.svg.setAttribute('aria-hidden', 'true');
    let walked = false;
    try {
      walked = !!localStorage.getItem(WALKED);
    } catch {
      // 无痕模式：每次都提示
    }
    this.el = h(
      'section',
      { class: 'finale', role: 'status' },
      this.svg,
      ...this.stones,
      this.walker,
      this.at,
      h(
        'div',
        { class: 'fin-text' },
        h('h2', { text: o.title }),
        this.sub,
        walked ? null : h('p', { class: 'fin-hint', text: t('ridgeHint') }),
        this.note,
        this.acts,
      ),
    );
    this.update(o.sub, o.actions, o.note);
    addEventListener('resize', this.place);
    this.svg.addEventListener('pointerdown', this.grab);
    // 浏览器对曲线上的 touch-action 不作数，会当成滚页面把手势收走：按下时就拦住
    this.svg.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
  }

  /** 这一页盖着的时候，对方可能走了、想再来一局，等级分也可能刚算好：跟着变 */
  update(sub: string, actions: ActionDef[], note = ''): void {
    this.sub.textContent = sub;
    this.note.textContent = note;
    this.note.hidden = !note;
    const key = actions.map((a) => `${a.id}|${a.label}|${!!a.primary}|${!!a.disabled}`).join();
    if (key === this.shown) return;
    this.shown = key;
    this.acts.replaceChildren(deeds([...actions, { id: 'see-board', label: t('seeBoard'), onClick: () => this.o.onClose() }]));
  }

  /** 山脊就是这盘棋的时间：左头是第一手，右头是最后一手 */
  private track(): void {
    void ridgeLine().then((line) => {
      this.ridge = line;
      if (line.length < 8) return this.svg.replaceChildren();
      const d = line.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
      this.svg.replaceChildren(
        ...['ridge-ink', 'ridge-hit'].map((c) => {
          const p = document.createElementNS(NS, 'path');
          p.setAttribute('d', d);
          p.setAttribute('class', c);
          return p;
        }),
      );
      // 山脊上停着一颗小子：看得见，才知道能拖
      const end = line.filter(([x]) => x < innerWidth - 24).pop() ?? line[line.length - 1];
      this.walker.classList.toggle('w', this.o.total % 2 === 0);
      this.walker.classList.toggle('b', this.o.total % 2 === 1);
      this.walker.style.transform = `translate(-50%, -50%) translate(${end[0]}px, ${end[1]}px)`;
      this.el.classList.add('ready');
    });
  }

  private readonly grab = (e: PointerEvent): void => {
    if (e.button || !this.ridge.length || this.el.classList.contains('walking')) return;
    const { ridge, svg } = this;
    const { total } = this.o;
    const [x0, x1] = [ridge[0][0], ridge[ridge.length - 1][0]];
    const id = e.pointerId;
    const sx = e.clientX;
    const sy = e.clientY;
    let n = total;
    let on = false;
    svg.setPointerCapture(id);
    const move = (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      if (!on) {
        if (Math.hypot(m.clientX - sx, m.clientY - sy) < 5) return;
        on = true;
        this.el.classList.add('walking');
        this.el.parentElement?.classList.add('walking');
      }
      const k = Math.max(0, Math.min(1, (m.clientX - x0) / (x1 - x0)));
      const i = k * (ridge.length - 1);
      const a = ridge[Math.floor(i)];
      const b = ridge[Math.ceil(i)];
      const f = i % 1;
      this.walker.style.transform = `translate(-50%, -50%) translate(${a[0] + (b[0] - a[0]) * f}px, ${a[1] + (b[1] - a[1]) * f}px)`;
      walkPeak(k);
      const now = Math.round(k * total);
      if (now === n && this.at.textContent) return;
      n = now;
      this.walker.classList.toggle('w', n > 0 && n % 2 === 0);
      this.walker.classList.toggle('b', n === 0 || n % 2 === 1);
      this.at.textContent = t('moveOf', { n, total });
      this.o.onWalk(n);
    };
    const stop = (keep: boolean) => (m: PointerEvent) => {
      if (m.pointerId !== id) return;
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', up);
      svg.removeEventListener('pointercancel', cancel);
      if (!on) return;
      try {
        localStorage.setItem(WALKED, '1');
      } catch {
        // 同上
      }
      this.el.classList.remove('walking');
      this.el.parentElement?.classList.remove('walking');
      this.at.textContent = '';
      // 走到头了，或者被系统打断：山长回来。停在半路：就留在那一手，棋盘接着能一手一手翻
      if (keep && n < total) return this.o.onStay(n);
      this.o.onWalk(total);
      walkPeak(null);
      this.track();
    };
    const up = stop(true);
    const cancel = stop(false);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', cancel);
  };

  /** 元素挂上页面以后调用。五颗子一动不动，棋盘散去，山从它们底下长出来 */
  play(): void {
    this.place();
    this.o.from?.forEach((r, k) => {
      const el = this.stones[k];
      const to = el?.getBoundingClientRect();
      if (!to?.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const dx = r.left + r.width / 2 - to.left - to.width / 2;
      const dy = r.top + r.height / 2 - to.top - to.height / 2;
      el.animate([{ transform: `translate(-50%, -50%) translate(${dx}px, ${dy}px) scale(${r.width / to.width})` }, { transform: 'translate(-50%, -50%)' }], { duration: 520, delay: k * 18, easing: 'cubic-bezier(.3,.9,.25,1)', fill: 'backwards' });
    });
    // 字只写一次，等山长出来了再写
    const from = performance.now();
    void showEnd(this.o.lost).then(() => setTimeout(() => {
      this.el.classList.add('grown');
      this.track();
    }, Math.max(0, 750 - (performance.now() - from))));
  }

  private readonly place = (): void => {
    const { board, line, size } = this.o;
    this.five.forEach((i, k) => {
      const r = (board.querySelector(`.stones .st[data-i="${i}"]`) ?? board).getBoundingClientRect();
      Object.assign(this.stones[k].style, { left: `${r.left + r.width / 2}px`, top: `${r.top + r.height / 2}px`, width: `${r.width}px`, fontSize: `${r.width}px` });
    });
    const [l, , r] = textBox(board.getBoundingClientRect());
    this.el.classList.toggle('beside', l > 0);
    this.el.style.setProperty('--fin-l', `${l}px`);
    this.el.style.setProperty('--fin-w', `${r - l - 24}px`);
    placeEnd(board, line, size);
    if (this.el.classList.contains('grown')) this.track();
  };

  /** 整页要走了：画面留着跟页面一起退场 */
  release(): void {
    removeEventListener('resize', this.place);
  }

  close(): void {
    this.release();
    this.el.remove();
    setPeak('ghost');
  }
}
