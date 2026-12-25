// 从 Mostone 主页过来的衔接。主页最后一帧是纸色和一颗黑子，index.html 的内联脚本在第一帧照着画了一颗；
// 主页事先问过棋子停在哪（src/relay-page.ts），所以通常已经在位；没问到、对不上时，
// 这里把它交给山脊上那颗真的：真子从交来的位置滑到自己的位置，途中从纯色圆换成带墨边的子（执白就换成白子），
// 落定时荡开两圈，山从它脚下洇开（peak.ts），画和字淡进来。
// 不挡操作：从第一刻起该点哪就点哪，棋子也能直接拖。

import { h } from './dom.ts';
import { isWide, ridgeAt } from './peak.ts';

interface Handed {
  /** 圆心，屏幕像素 */
  x: number;
  y: number;
  r: number;
  t: 'light' | 'dark';
  white: boolean;
  /** 棋子的图，内联脚本已经在取了 */
  img: HTMLImageElement;
}

const SLIDE = 420;
/** 图还没到、自己会淡进来的那几张（picture.ts），这里不重复管 */
const fading = (e: Element): boolean => e.getAnimations().some((a) => a.id === 'late');
const EASE = 'cubic-bezier(0.3, 0.7, 0.2, 1)';

export interface Relay {
  /** 滑到山脊第 v 处要多久；已经在那里就是 0 */
  slide(v: number): number;
  /** 首页建好了：开始放 */
  land(home: HTMLElement): void;
}

/** 没有交接就是 null */
export function takeRelay(): Relay | null {
  const w = window as { __relay?: Handed };
  const from = w.__relay;
  const cover = document.querySelector<HTMLElement>('.relay');
  delete w.__relay;
  if (!from) {
    cover?.remove();
    return null;
  }
  const { x, y } = from;
  const slide = (v: number): number => {
    const box = document.querySelector('.peak-home')!.getBoundingClientRect();
    const [a, b] = ridgeAt(v, isWide());
    return Math.hypot(box.left + a * box.width - x, box.top + b * box.height - y) < 3 ? 0 : SLIDE;
  };
  const land = (home: HTMLElement): void => {
    const root = document.documentElement;
    const done = () => {
      cover?.remove();
      delete root.dataset.relay;
      delete root.dataset.relayWhite;
      delete root.dataset.relayBreath;
      for (const k of ['x', 'y', 'd', 'b']) root.style.removeProperty(`--relay-${k}`);
    };
    const stone = home.querySelector<HTMLElement>('.ridge-stone');
    if (!stone || !cover) return done();
    const to = stone.getBoundingClientRect();
    // 正呼吸到多大就从多大接，不跳回原样
    const size = cover.querySelector('.relay-dot')?.getBoundingClientRect().width || from.r * 2;
    const [dx, dy] = [x - (to.left + to.width / 2), y - (to.top + to.height / 2)];
    const far = Math.hypot(dx, dy) >= 3;
    const ms = far ? SLIDE : 260;
    const dot = h('i', { class: `relay-dot in${from.t === 'dark' ? ' dark' : ''}${from.white ? ' white' : ''}` });
    // 描边的粗细按那边的大小算
    dot.style.setProperty('--relay-d', `${to.width}px`);
    stone.append(dot);
    stone.animate([{ transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(${size / to.width})` }, { transform: 'translate(-50%, -50%) scale(1)' }], { duration: ms, easing: EASE });
    // 带墨边的子图好了，纯色的才淡掉；一直没好（网断了）就由它撑着，山脊上不会空一块
    void from.img.decode().then(
      () => dot.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms * 0.8, delay: 40, easing: 'linear', fill: 'both' }).finished.then(() => dot.remove(), () => dot.remove()),
      () => undefined,
    );
    // 画、字、导航淡进来；棋子不参与，它一直在
    const others = [...home.children].flatMap((e) => (e.matches('.world') ? [...e.children] : [e])).filter((e) => e !== stone && !fading(e));
    for (const e of others) e.animate([{ opacity: 0, offset: 0 }], { duration: 520, delay: from.t !== root.dataset.theme ? 340 : far ? 200 : 120, easing: 'ease-out', fill: 'backwards' });
    // 荡开两圈
    [0, 140].forEach((d, i) => {
      const ring = h('i', { class: 'relay-ring', 'aria-hidden': 'true' });
      stone.append(ring);
      ring.animate([{ transform: 'scale(1)', opacity: 0.55 }, { transform: `scale(${i ? 3.4 : 5})`, opacity: 0 }], { duration: 820, delay: (far ? ms * 0.72 : 40) + d, easing: 'cubic-bezier(0.15, 0.7, 0.3, 1)', fill: 'both' }).finished.then(
        () => ring.remove(),
        () => ring.remove(),
      );
    });
    // 两边深浅不同：底色从那边的过渡到这边的
    if (from.t === root.dataset.theme) return done();
    cover.replaceChildren();
    // 山那张画布是不透明的：垫在山的上面、棋子和字的下面
    document.getElementById('peak')!.after(cover);
    cover.style.zIndex = '0';
    cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 360, easing: 'ease-out', fill: 'both' }).finished.then(done, done);
  };
  return { slide, land };
}
