// 一幅长卷：几个标签页各是其中一段，同一颗子走遍四处。
// 对弈：子停在山上（home.ts、peak.ts）；题目：子悬在水上，荡开水纹；棋谱：下出来的山连成一片；我的：子升起来成了月亮。
// 画都在页面顶上的空处，随页面一起卷走，不垫在字后面。换标签时子自己飞过去（transition.ts 找 .wander）。

import { getLang, t } from '../i18n.ts';
import { BLACK, SIZE, colorOfMove } from '../game/rules.ts';
import type { EndScene, Job, Painting } from '../ink/scene.ts';
import { whenText } from '../modes/format.ts';
import type { Navigate } from '../modes/types.ts';
import { outcome, type GameRecord } from '../store/records.ts';
import { h } from './dom.ts';
import { ridgeOf, seedOf } from './peak.ts';

// ---------- 一张一张地画 ----------

interface Task {
  job: Job;
  /** 画在哪：页面走了就不画，眼前的先画 */
  el: HTMLCanvasElement;
  done: (p: Painting) => void;
}
const queue: Task[] = [];
let hand: Worker | null = null;
let doing: Task | null = null;
let rest = 0;

function next(): void {
  if (doing) return;
  for (let i = queue.length - 1; i >= 0; i--) if (!queue[i].el.isConnected) queue.splice(i, 1);
  const seen = queue.findIndex(({ el }) => {
    const r = el.getBoundingClientRect();
    return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
  });
  doing = queue.splice(Math.max(0, seen), 1)[0] ?? null;
  clearTimeout(rest);
  if (!doing) {
    rest = window.setTimeout(() => {
      hand?.terminate();
      hand = null;
    }, 4000);
    return;
  }
  if (!hand) {
    hand = new Worker(new URL('../ink/worker.ts', import.meta.url), { type: 'module' });
    hand.onmessage = (e: MessageEvent<Painting>) => {
      const mine = doing;
      doing = null;
      mine?.done(e.data);
      next();
    };
    // 开不了后台线程：没有画，页面照常用
    hand.onerror = () => {
      hand?.terminate();
      hand = null;
      doing = null;
      queue.length = 0;
    };
  }
  hand.postMessage(doing.job);
}

/** 画过的留着：换个筛选、来回翻页不用重画。太多了就丢掉最早的 */
const kept = new Map<string, HTMLCanvasElement>();

function art(key: string, job: Job, fade?: (x: number, y: number) => number): HTMLCanvasElement {
  const had = kept.get(key);
  if (had) {
    had.classList.remove('fresh');
    return had;
  }
  const c = h('canvas', { class: 'art', 'aria-hidden': 'true' });
  const go = () =>
    void queue.push({
      job,
      el: c,
      done: (p) => {
        c.width = p.W;
        c.height = p.H;
        const im = new ImageData(p.W, p.H);
        for (let i = 0; i < p.ink.length; i++) {
          if (!p.ink[i]) continue;
          const a = 1 - Math.exp(-3.4 * (p.ink[i] / 255) ** 2);
          im.data.set([13, 16, 17, 255 * a * (fade ? fade((i % p.W) / p.W, Math.floor(i / p.W) / p.H) : 1)], i * 4);
        }
        c.getContext('2d')!.putImageData(im, 0, 0);
        c.classList.add('fresh');
        kept.set(key, c);
        if (kept.size > 48) kept.delete(kept.keys().next().value!);
      },
    });
  // 看得见了才画：几百盘的群山不用一次画完
  new IntersectionObserver((es, io) => {
    if (!es.some((e) => e.isIntersecting)) return;
    io.disconnect();
    go();
    next();
  }).observe(c);
  return c;
}

const sharp = (): number => Math.max(1, Math.min(2, devicePixelRatio));
/** 每次打开网站换一次笔 */
const vary = 1 + Math.floor(Math.random() * 97);

// ---------- 题目：水 ----------

/** 连着做几天，就有几圈水纹（最少三圈，最多七圈） */
export function waterScene(days: number): HTMLElement {
  const rings = Math.min(7, 3 + days);
  return h('div', { class: 'scene water', 'aria-hidden': 'true' }, art(`water${rings}`, { kind: 'water', w: 250, h: 150, q: sharp(), vary, at: [160, 106], rings }), h('span', { class: 'st b wander' }));
}

// ---------- 我的：月 ----------

export function moonScene(): HTMLElement {
  return h('div', { class: 'scene moon', 'aria-hidden': 'true' }, art('moon', { kind: 'moon', w: 340, h: 170, q: sharp(), vary, at: [232, 74], r: 23 }), h('span', { class: 'st w wander', style: '--v:2' }));
}

// ---------- 棋谱：下出来的山 ----------

/** 群山里点开的那一座：五颗子从哪里起飞，棋谱回放页接着用 */
let opened: { id: string; from: DOMRect[] } | null = null;
export function takeOpened(id: string): DOMRect[] | null {
  const o = opened;
  opened = null;
  return o?.id === id ? o.from : null;
}

const CELL = 22.6;
const TALL = 390;
/** 山脚落在同一条线上，几座山才连得起来 */
const FOOT = 288;
/** 缩小一半放进棋谱页 */
const K = 0.5;
const SHOW = 300;

/** 这盘棋的山，摆进一张小画里。形状由落子决定，和赢棋那一刻是同一座 */
function peakOf(r: GameRecord, w: number): { scene: EndScene; five: [number, number][]; lead: 1 | 2 } {
  const line = r.result.line!;
  const { ridge, five } = ridgeOf(line, SIZE);
  const xy = (i: number): [number, number] => [(i % SIZE) * CELL, Math.floor(i / SIZE) * CELL];
  const at = five.map(xy);
  const U = TALL * 0.125;
  const dx = w / 2 - (at[0][0] + at[4][0]) / 2;
  const top = ridge === 'tall' ? Math.min(...at.map((p) => p[1])) + U * 3.2 : Math.max(...at.map((p) => p[1])) + U * 1.9;
  const put = ([x, y]: [number, number]): [number, number] => [x + dx, y + FOOT - top];
  const lead = r.result.winner as 1 | 2;
  const rest = r.moves.map((m, n) => ({ m, c: colorOfMove(n) })).filter((x) => !line.includes(x.m));
  const spots = (own: boolean) => rest.filter((x) => (x.c === lead) === own).map((x) => put(xy(x.m)));
  return { scene: { w, h: TALL, ridge, five: at.map(put), cell: CELL, mine: spots(true), theirs: spots(false), clear: [-9e4, 9e4, 9e4, 9e5] }, five: at.map(put), lead };
}

const soft = (a: number, b: number, x: number) => {
  const v = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return v * v * (3 - 2 * v);
};

/** 有没有山：连成五子的棋才有 */
export const hasPeak = (r: GameRecord): boolean => r.game !== 'go' && r.result.reason === 'five' && r.result.winner !== 0 && (r.result.line?.length ?? 0) >= 5;

/** 群山：一盘一座，最近的在最前面，横着拖着看，点哪座打开哪盘 */
export function rangeScene(list: GameRecord[], nav: Navigate, nameOf: (r: GameRecord) => string): HTMLElement | null {
  const games = list.filter(hasPeak);
  if (!games.length) return null;
  const room = Math.min(innerWidth, 1000);
  // 只有一两座时画宽一些，把这一段铺满
  const w = Math.round(Math.max(480, Math.min(games.length === 1 ? 900 : 680, (room / games.length / K) * 1.35)));
  return h(
    'nav',
    { class: 'range', 'aria-label': t('rangeLabel') },
    ...games.map((r, n) => {
      const { scene, five, lead } = peakOf(r, w);
      const href = `/records/${r.id}`;
      const stones = five.map(([x, y], i) => h('span', { class: `st ${lead === BLACK ? 'b' : 'w'}${n === 0 && i === 4 ? ' wander' : ''}`, style: `left:${x * K}px;top:${y * K}px;--v:${(r.result.line![i] * 7) % 5};--r:${(r.result.line![i] * 137) % 360}deg` }));
      return h(
        'a',
        {
          href,
          class: outcome(r) === 'loss' ? 'peak pale' : 'peak',
          draggable: 'false',
          'aria-label': `${t('seeMountain')}${getLang() === 'zh' ? '：' : ': '}${nameOf(r)}`,
          style: `width:${w * K}px;--cx:${((five[2][0] / w) * 100).toFixed(1)}%;--cy:${((five[2][1] / SHOW) * 100).toFixed(1)}%`,
          on: {
            click: (e: MouseEvent) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              opened = { id: r.id, from: stones.map((s) => s.getBoundingClientRect()) };
              nav(href);
            },
          },
        },
        art(`${r.id}/${w}`, { kind: 'end', q: K * sharp(), vary: seedOf(r.moves), scene }, (x, y) => soft(0, 0.2, x) * soft(1, 0.8, x) * soft(SHOW / TALL, (SHOW - 84) / TALL, y)),
        ...stones,
        h('small', { text: whenText(r.endedAt) }),
      );
    }),
  );
}
