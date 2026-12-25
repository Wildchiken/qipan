// 整站背后的那座山。它只在两处出现：首页，和赢棋之后。
// 下棋、看题、翻棋谱时退走，不从字和棋盘后面穿过去。赢了，连成的五颗子就在原地长成一座山。两座山都是打开时现场画的（src/ink/），这里管什么时候画、画哪座、多浓。

import { HOME, type EndScene, type Job, type Painting, type Ridge } from '../ink/scene.ts';
import { startFlow, water } from './flow.ts';
import { ridge } from './seat.ts';

export type { Ridge };
export type PeakMode = 'home' | 'ghost' | 'far' | 'end';

/** 横着的屏幕（和 CSS 里的 min-aspect-ratio: 6/5 是同一条线） */
const wideQuery = matchMedia('(min-aspect-ratio: 6/5)');
export const isWide = (): boolean => wideQuery.matches;
const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** 画布放大几倍：够清楚就行，不跟着大屏无限放大 */
const scale = (w: number, lo: number, hi: number) => clamp((innerWidth * devicePixelRatio) / w, lo, hi);

/** 开一个后台线程画一张，画完就关。第一张用 index.html 里早早开好的那个 */
function paint(job: Job): Promise<Painting> {
  return new Promise((ok, no) => {
    const page = window as { __ink?: Worker };
    const w = page.__ink ?? new Worker(new URL('../ink/worker.ts', import.meta.url), { type: 'module' });
    delete page.__ink;
    const end = (f: () => void) => {
      w.terminate();
      f();
    };
    w.onmessage = (e: MessageEvent<Painting>) => end(() => ok(e.data));
    w.onerror = () => end(() => no(new Error('ink')));
    w.postMessage(job);
  });
}

/** 打开网站时调用一次：画首页的山，从山脚往上洇开。每次打开运笔都不一样。
    seat：有棋子要落在山脊的第 v 处，ready 时落定，山等它落稳了从它脚下洇开 */
export function startPeak(seat?: { v: number; ready: number }): void {
  const flow = startFlow();
  if (!flow) return;
  const { el } = flow.home;
  const vary = 1 + Math.floor(Math.random() * 997);
  let turn = 0;
  const draw = (ms: number, on?: typeof seat) => {
    const mine = ++turn;
    const wide = isWide();
    // 很旧的手机画得慢，或者浏览器开不了后台线程：先用备好的一张顶上，不让首页空着
    const spare = window.setTimeout(() => el.classList.add('spare'), 1400);
    void paint({ kind: 'home', wide, q: wide ? scale(HOME.wide.w, 1.1, 1.7) : scale(HOME.tall.w, 1.6, 2.6), vary, from: on && ridgeAt(on.v, wide) }).then(
      (art) => {
        clearTimeout(spare);
        if (mine !== turn) return;
        const late = el.classList.contains('spare');
        flow.bloom(flow.home, art, calm() || late ? 0 : ms, on ? Math.max(0, on.ready - performance.now()) : 0);
        // 备好的那张淡掉，露出底下现画的这张
        if (!late) return;
        const gone = () => el.classList.remove('spare');
        el.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], { duration: calm() ? 0 : 600, easing: 'ease-out' }).finished.then(gone, gone);
      },
      () => {
        clearTimeout(spare);
        el.classList.add('spare');
      },
    );
  };
  draw(1300, seat);
  // 手机横过来：换另一张构图
  wideQuery.addEventListener('change', () => draw(700));
}

/** 山脊上的一点，见 seat.ts */
export const ridgeAt = (v: number, wide = isWide()): [number, number] => ridge(v, wide);

let first = true;
/** 终局那座山多浓：输了淡一些 */
let strength = 1;

export function setPeak(mode: PeakMode): void {
  const root = document.documentElement;
  const flow = water();
  root.dataset.peak = mode;
  if (!flow) return;
  flow.ambient = mode === 'home' || mode === 'end';
  flow.fade(flow.home, mode === 'home' ? 1 : 0, first);
  flow.fade(flow.end, mode === 'end' ? strength : 0);
  first = false;
  flow.linger();
}

/** 手指正拖着页面往回走：两座山跟着手指一起淡入淡出。p 从 0（还在对局）到 1（回到上一页）；赢棋的山还跟着横着移 dx */
export function leanPeak(p: number, home: boolean, dx = 0, ms = 0): void {
  const flow = water();
  if (!flow) return;
  Object.assign(flow.end.el.style, { transition: ms ? `margin-left ${ms}ms cubic-bezier(.2,.8,.2,1)` : '', marginLeft: dx ? `${dx}px` : '' });
  // 棋盘还大的时候山不出来，不从棋盘后面穿过去
  const k = clamp((p - 0.45) / 0.55, 0, 1);
  flow.fade(flow.home, home ? k * k * (3 - 2 * k) : 0);
  flow.fade(flow.end, document.documentElement.dataset.peak === 'end' ? strength * Math.max(0, 1 - p / 0.3) : 0);
}

/** 五连是哪种走向（idx 是棋盘格号） */
export function ridgeOf(line: readonly number[], size: number): { ridge: Ridge; five: number[] } {
  const xy = (i: number) => [i % size, Math.floor(i / size)] as const;
  const five = [...line].sort((a, b) => xy(a)[0] - xy(b)[0] || xy(b)[1] - xy(a)[1]).slice(0, 5);
  const [ax, ay] = xy(five[0]);
  const [bx, by] = xy(five[4] ?? five[five.length - 1]);
  return { ridge: ax === bx ? 'tall' : ay === by ? 'flat' : by < ay ? 'up' : 'down', five };
}

/** 这盘棋的指纹：落子顺序一样，山才一样；两边联机看到的是同一座 */
export function seedOf(moves: readonly number[]): number {
  let n = 2166136261;
  for (const m of moves) n = Math.imul(n ^ (m + 7), 16777619);
  return 1 + ((n >>> 0) % 9973);
}

/** 五颗子、其余的子此刻在屏幕上的哪里 */
function sceneOf(board: HTMLElement, line: readonly number[], size: number): EndScene | null {
  const { ridge, five } = ridgeOf(line, size);
  const at = (el: Element): [number, number] => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };
  const stones = [...board.querySelectorAll<HTMLElement>('.stones .st')];
  const by = new Map(stones.map((e) => [Number(e.dataset.i), e]));
  const own = five.map((i) => by.get(i));
  if (own.some((e) => !e)) return null;
  const mineCls = own[0]!.classList.contains('w') ? 'w' : 'b';
  const rest = stones.filter((e) => !line.includes(Number(e.dataset.i)));
  const b = board.getBoundingClientRect();
  return {
    w: innerWidth,
    h: innerHeight,
    ridge,
    five: own.map((e) => at(e!)),
    cell: own[0]!.getBoundingClientRect().width / 0.92,
    mine: rest.filter((e) => e.classList.contains(mineCls)).map(at),
    theirs: rest.filter((e) => !e.classList.contains(mineCls)).map(at),
    clear: textBox(b),
  };
}

/** 终局那几行字放哪：棋盘右边够宽就放右边，不够就在底下。返回左、上、右、下 */
export function textBox(board: DOMRect): [number, number, number, number] {
  const gap = Math.max(28, innerWidth * 0.035);
  if (innerWidth - board.right > 300) return [board.right + gap, innerHeight * 0.6, innerWidth, innerHeight];
  return [0, innerHeight - 262, innerWidth, innerHeight];
}

interface Coming {
  scene: EndScene;
  vary: number;
  art: Promise<Painting | null>;
}
let coming: Coming | null = null;

const order = (scene: EndScene, vary: number): Coming => ({
  scene,
  vary,
  art: paint({ kind: 'end', q: clamp(devicePixelRatio, 1.1, Math.min(2.2, Math.sqrt(2_600_000 / (scene.w * scene.h)))), vary, scene }).catch(() => null),
});

const samePlace = (a: EndScene, b: EndScene): boolean =>
  a.w === b.w && Math.abs(a.h - b.h) <= 1 && a.five.every((p, i) => Math.hypot(p[0] - b.five[i][0], p[1] - b.five[i][1]) < 2);

/** 五连的那一刻就开始画，等棋盘散开时已经画好了 */
export function prepareEnd(board: HTMLElement, line: readonly number[], size: number, moves: readonly number[]): void {
  const scene = sceneOf(board, line, size);
  const vary = seedOf(moves);
  // 同一盘再看一次：山已经画好（或正在画），接着用
  if (scene && coming && coming.vary === vary && samePlace(coming.scene, scene)) return;
  // 上一盘的山还留在画布上：先拿走，不然新的画得慢时会先露出旧的
  water()?.clear(water()!.end);
  coming = scene && order(scene, vary);
  const mine = coming;
  void mine?.art.then((art) => {
    // 没画成：下次重新画
    if (!art && mine === coming) coming = null;
    // 趁画面不动的时候送进显卡
    if (art && mine === coming && document.documentElement.dataset.peak !== 'end') water()?.load(water()!.end, art);
  });
}

/** 把山对准棋盘上那五颗子：页面卷动了就平移，窗口大小变了就重画 */
export function placeEnd(board: HTMLElement, line: readonly number[], size: number): void {
  const flow = water();
  const now = sceneOf(board, line, size);
  if (!flow || !coming || !now) return;
  const was = coming.scene;
  if (was.w !== now.w || Math.abs(was.h - now.h) > 1 || Math.abs(was.cell - now.cell) > 0.1) {
    coming = order(now, coming.vary);
    if (document.documentElement.dataset.peak === 'end') reveal(0, 0);
  }
  const s = coming.scene;
  Object.assign(flow.end.el.style, { left: `${now.five[0][0] - s.five[0][0]}px`, top: `${now.five[0][1] - s.five[0][1]}px`, width: `${s.w}px`, height: `${s.h}px` });
  flow.wake();
}

/** 终局那座山的山脊线（屏幕坐标，从左到右），只取看得见墨的那一段 */
export async function ridgeLine(): Promise<[number, number][]> {
  const mine = coming;
  const art = await mine?.art;
  const el = water()?.end.el;
  if (!art?.ridge || !mine || mine !== coming || !el) return [];
  const { W, H, ink, ridge } = art;
  const q = W / mine.scene.w;
  const inked = (x: number) => {
    let top = 0;
    for (let y = Math.max(0, ridge[x] | 0), e = Math.min(H, y + 14 * q); y < e; y++) top = Math.max(top, ink[y * W + x]);
    return top > 60;
  };
  const xs = mine.scene.five.map((p) => p[0]);
  // 从五颗子那里往两边找，墨断开一大截就到头了
  const reach = (from: number, dir: 1 | -1) => {
    let end = from;
    for (let x = from, gap = 0; x > 30 && x < mine.scene.w - 26 && gap < 40; x += dir * 4) {
      if (inked(Math.round(x * q))) {
        end = x;
        gap = 0;
      } else gap += 4;
    }
    return end;
  };
  const x0 = reach(Math.min(...xs), -1);
  const x1 = reach(Math.max(...xs), 1);
  const at = el.getBoundingClientRect();
  const out: [number, number][] = [];
  for (let x = x0; x <= x1; x += 6) {
    let sum = 0;
    let n = 0;
    for (let i = -12; i <= 12; i += 3) {
      const c = Math.round((x + i) * q);
      if (c < 0 || c >= W) continue;
      sum += ridge[c];
      n++;
    }
    out.push([at.left + x, at.top + sum / n / q]);
  }
  return out;
}

/** 沿着山脊重走这盘棋：k 是走到几成，山长到几成。null 是走完了，山回到原来的样子 */
export function walkPeak(k: number | null): void {
  const flow = water();
  if (!flow) return;
  flow.fade(flow.end, k === null ? strength : 0.2);
  flow.grow(flow.end, k ?? 1);
}

function reveal(ms: number, wait: number): void {
  const mine = coming;
  const from = performance.now();
  void mine?.art.then((art) => {
    if (art && mine === coming && document.documentElement.dataset.peak === 'end') water()?.bloom(water()!.end, art, ms, Math.max(0, wait - (performance.now() - from)));
  });
}

/** 返回：山画好、开始往外洇的那一刻（画不出来或太慢就不再等） */
export function showEnd(pale: boolean): Promise<unknown> {
  strength = pale ? 0.5 : 1;
  water()?.end.el.classList.toggle('pale', pale);
  setPeak('end');
  // 棋盘散开的同时，墨从五颗子底下洇出来
  if (calm()) reveal(0, 0);
  else reveal(2100, 220);
  return Promise.race([coming?.art, new Promise((ok) => setTimeout(ok, 2500))]);
}
