// 棋盘：纸面和棋线用 SVG 画，棋子用 HTML 圆片画（可以叠多层柔和投影，质感更好）。
// 手机上手指会挡住落点，所以默认"两步落子"：第一次点只放一个半透明的预览子，
// 并用十字线标出所在的行列；可以按住拖动调整；再点一次预览子或按"落子"才真正下。

import { s } from './dom.ts';
import { playStone } from './sound.ts';
import { settings } from '../store/settings.ts';
import { BLACK, type Color } from '../game/rules.ts';

export interface BoardState {
  stones: Uint8Array;
  last: number;
  winLine?: number[] | null;
  /** 每个格子是第几手（从 1 开始，0 表示不显示） */
  numbers?: Int16Array | null;
  /** 现在能不能由本机落子；能的话是哪种颜色 */
  turn: Color | null;
  /** 复盘标注：棋子右上角的小印（好/疑/败），或者虚线圈出的推荐点 */
  notes?: BoardNote[] | null;
  /** 有标注时也照样标出最后一手 */
  keepLast?: boolean;
  /** 黑棋禁手点：画 ×，本机执黑时不能下 */
  banned?: readonly number[] | null;
  /** 不能下的点（围棋的自杀、打劫），不画记号 */
  illegal?: readonly number[] | null;
  /** 围棋：只剩一口气的子（外加朱砂圈）和那口气（虚线小圈） */
  atari?: readonly number[] | null;
  libs?: readonly number[] | null;
  /** 围棋：刚被提掉的子，留一个淡影 */
  taken?: readonly { idx: number; color: Color }[] | null;
  /** 明确指定刚落下的一颗（围棋提子后子数会变少，猜不准）；-1 表示没有 */
  fresh?: number;
  /** 围棋数子：每个点算谁的（0 不算），空点和死子上画小方块 */
  territory?: Uint8Array | null;
  /** 围棋数子：死子（画成半透明） */
  dead?: readonly number[] | null;
  /** 点死子模式：点任何一个点都交给 onPick，不落子 */
  pick?: boolean;
}

export interface BoardNote {
  idx: number;
  kind: 'good' | 'dubious' | 'bad' | 'ring' | 'alt';
  label: string;
}

export interface BoardOptions {
  onPlay?: (idx: number) => void;
  onGhostChange?: (idx: number) => void;
  confirm?: () => boolean;
  /** 点到不能下的空点：禁手（banned）或围棋的自杀、打劫（illegal） */
  onReject?: (idx: number, why: 'banned' | 'illegal') => void;
  /** 只展示（首页插画等）：不响应点击、不出声 */
  still?: boolean;
  /** 点死子模式下点了一个点 */
  onPick?: (idx: number) => void;
}

/** 星位：五子棋 15 路三三和天元；围棋按路数 */
export function starPoints(size: number): [number, number][] {
  const span = size - 1;
  const c = Math.floor(span / 2);
  if (size <= 7) return [[c, c]];
  const e = size >= 13 ? 3 : 2;
  const corners: [number, number][] = [[e, e], [span - e, e], [e, span - e], [span - e, span - e], [c, c]];
  if (size === 19) corners.push([c, e], [c, span - e], [e, c], [span - e, c]);
  return corners;
}

/** 棋盘四周留白（格），坐标字写在留白里 */
const M = 1.05;
let uid = 0;

// 纸纹：两层分形噪声。实时 SVG 滤镜每次重画都要在 CPU 上重算（Safari 换页时一帧能卡上百毫秒），
// 所以整站只算一次，画成位图，所有棋盘贴同一张（纸纹跟着棋盘实际大小走，不分路数）。
const FIBER_SPAN = 16.1;
const FIBER_PX = 768;
const FIBER =
  `<svg xmlns="http://www.w3.org/2000/svg" width="${FIBER_PX}" height="${FIBER_PX}" viewBox="0 0 ${FIBER_SPAN} ${FIBER_SPAN}">` +
  `<filter id="f" x="0" y="0" width="100%" height="100%">` +
  `<feTurbulence type="fractalNoise" baseFrequency="0.32" numOctaves="3" seed="7" result="m"/>` +
  `<feColorMatrix in="m" values="0 0 0 0 .42 0 0 0 0 .33 0 0 0 0 .2 0 0 0 .08 0" result="mo"/>` +
  `<feTurbulence type="fractalNoise" baseFrequency="20" numOctaves="2" seed="3" result="g"/>` +
  `<feColorMatrix in="g" values="0 0 0 0 .35 0 0 0 0 .28 0 0 0 0 .18 0 0 0 .07 0" result="gr"/>` +
  `<feMerge><feMergeNode in="mo"/><feMergeNode in="gr"/></feMerge></filter>` +
  `<rect width="${FIBER_SPAN}" height="${FIBER_SPAN}" filter="url(#f)"/></svg>`;
let fiberURL = '';
let fiberStarted = false;
const fiberWaiting = new Set<SVGImageElement>();

/** 先把纸纹做好：启动后空闲时调用，换页时就不用现算 */
export function prepareFiber(): void {
  if (fiberStarted || typeof Image === 'undefined' || typeof document === 'undefined') return;
  fiberStarted = true;
  const done = (url: string) => {
    fiberURL = url;
    for (const im of fiberWaiting) im.setAttribute('href', url);
    fiberWaiting.clear();
  };
  const svgURL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(FIBER)}`;
  const img = new Image();
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = c.height = FIBER_PX;
      const g = c.getContext('2d');
      if (!g) throw new Error('no canvas');
      g.drawImage(img, 0, 0);
      c.toBlob((b) => done(b ? URL.createObjectURL(b) : svgURL), 'image/png');
    } catch {
      done(svgURL);
    }
  };
  img.src = svgURL;
}

function fiberLayer(span: number): SVGImageElement {
  const im = s('image', { x: -M, y: -M, width: span, height: span, class: 'board-fiber', preserveAspectRatio: 'none' }) as SVGImageElement;
  if (fiberURL) im.setAttribute('href', fiberURL);
  else {
    fiberWaiting.add(im);
    prepareFiber();
  }
  return im;
}

export class BoardView {
  readonly el: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly crossG: SVGGElement;
  private readonly winG: SVGGElement;
  private readonly stonesEl: HTMLDivElement;
  private readonly marksEl: HTMLDivElement;
  private state: BoardState;
  private ghost = -1;
  private hover = -1;
  private pressed = false;
  private downIdx = -1;
  private ghostAtDown = -1;
  private moved = false;
  private prevCount = -1;
  private prevLast = -1;
  private readonly size: number;
  private readonly opts: BoardOptions;
  private readonly uid: string;

  constructor(size: number, opts: BoardOptions = {}) {
    this.size = size;
    this.opts = opts;
    this.state = { stones: new Uint8Array(size * size), last: -1, turn: null };
    const id = `b${++uid}`;
    this.uid = id;
    const span = size - 1 + M * 2;
    this.el = document.createElement('div');
    this.el.className = 'board';
    this.el.dataset.size = String(size);
    this.el.style.setProperty('--span', String(span));
    this.svg = s('svg', { viewBox: `${-M} ${-M} ${span} ${span}`, role: 'img', 'aria-label': 'board' });

    const defs = s('defs');
    defs.innerHTML = `
      <filter id="${id}-bleed" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="0.12"/></filter>
      <radialGradient id="${id}-glow" cx="50%" cy="46%" r="75%">
        <stop offset="0%" stop-color="#fffaf0" stop-opacity="0.35"/>
        <stop offset="70%" stop-color="#fffaf0" stop-opacity="0"/>
        <stop offset="100%" stop-color="#6b4f28" stop-opacity="0.06"/>
      </radialGradient>`;
    this.svg.append(defs);
    this.svg.append(
      s('rect', { x: -M, y: -M, width: span, height: span, class: 'board-bg' }),
      fiberLayer(span),
      s('rect', { x: -M, y: -M, width: span, height: span, class: 'board-glow', fill: `url(#${id}-glow)` }),
      s('rect', { x: -0.38, y: -0.38, width: size - 1 + 0.76, height: size - 1 + 0.76, class: 'frame' }),
    );
    let grid = '';
    for (let i = 1; i < size - 1; i++) grid += `M0 ${i}H${size - 1}M${i} 0V${size - 1}`;
    this.svg.append(
      s('path', { d: grid, class: 'grid' }),
      s('rect', { x: 0, y: 0, width: size - 1, height: size - 1, class: 'grid-edge' }),
    );
    for (const [x, y] of starPoints(size)) this.svg.append(s('circle', { cx: x, cy: y, r: 0.1, class: 'star' }));
    const letters = 'ABCDEFGHJKLMNOPQRST';
    const coords = s('g', { class: 'coords', 'aria-hidden': 'true' });
    for (let i = 0; i < size; i++) {
      const col = s('text', { x: i, y: size - 1 + 0.82 });
      col.textContent = letters[i];
      const row = s('text', { x: -0.82, y: i });
      row.textContent = String(size - i);
      coords.append(col, row);
    }
    this.crossG = s('g', { class: 'cross' });
    this.winG = s('g', { class: 'win' });
    this.svg.append(coords, this.crossG, this.winG);

    this.stonesEl = document.createElement('div');
    this.stonesEl.className = 'layer stones';
    this.marksEl = document.createElement('div');
    this.marksEl.className = 'layer marks';
    this.el.append(this.svg, this.stonesEl, this.marksEl);
    this.applyLook();
    if (!opts.still) this.bindPointer();
  }

  /** 棋盘样式、棋子样式、坐标开关（设置改了以后调用） */
  applyLook(): void {
    const st = settings();
    this.el.dataset.board = st.board;
    this.el.dataset.stones = st.stones;
    this.el.classList.toggle('show-coords', st.coords && !this.opts.still);
  }

  update(state: BoardState): void {
    this.state = state;
    if (this.ghost >= 0 && (state.turn === null || state.stones[this.ghost])) this.setGhost(-1);
    if (state.turn === null) this.hover = -1;
    this.draw();
  }

  /**
   * 只看棋盘的一块（做题时子都挤在一角，整张 15 路在手机上格子太小）：
   * 给一个方形窗口（棋盘坐标，0 到 size-1，可以带到边框外的留白），整张棋盘放大到窗口填满；
   * null 恢复整张。棋盘外框不动，放大的是里面的线、子和标记。
   */
  focus(win: { x: number; y: number; w: number } | null): void {
    const S = this.size - 1 + M * 2;
    if (!win || win.w >= S - 0.01) {
      this.el.classList.remove('zoomed');
      this.el.style.removeProperty('--zk');
      this.el.style.removeProperty('--zx');
      this.el.style.removeProperty('--zy');
      return;
    }
    this.el.classList.add('zoomed');
    this.el.style.setProperty('--zk', (S / win.w).toFixed(4));
    this.el.style.setProperty('--zx', `${((-(win.x + M) / S) * 100).toFixed(3)}%`);
    this.el.style.setProperty('--zy', `${((-(win.y + M) / S) * 100).toFixed(3)}%`);
  }

  /** 提示等场景：从外部放一个预览子 */
  setGhost(idx: number): void {
    if (idx === this.ghost) return;
    this.ghost = idx;
    this.opts.onGhostChange?.(idx);
    this.draw();
  }

  get ghostIndex(): number {
    return this.ghost;
  }

  /** "落子"按钮：确认预览子 */
  commitGhost(): void {
    const g = this.ghost;
    if (g < 0 || this.state.turn === null || this.state.stones[g]) return;
    this.setGhost(-1);
    this.opts.onPlay?.(g);
  }

  private pos(i: number): string {
    const n = this.size;
    const span = n - 1 + M * 2;
    const x = (((i % n) + M) / span) * 100;
    const y = ((Math.floor(i / n) + M) / span) * 100;
    return `left:${x.toFixed(3)}%;top:${y.toFixed(3)}%`;
  }

  private stone(c: number, i: number, cls = ''): HTMLDivElement {
    const d = document.createElement('div');
    d.className = `st ${c === BLACK ? 'b' : 'w'}${cls ? ' ' + cls : ''}`;
    d.setAttribute('style', this.pos(i));
    d.dataset.i = String(i);
    return d;
  }

  private draw(): void {
    const { stones, last, winLine, numbers, turn } = this.state;
    const n = this.size;
    this.stonesEl.replaceChildren();
    this.marksEl.replaceChildren();
    this.crossG.replaceChildren();
    this.winG.replaceChildren();

    // 新落下的一颗：动画 + 声音（恢复对局、整盘重画时不响）
    let count = 0;
    for (let i = 0; i < stones.length; i++) if (stones[i]) count++;
    const fresh =
      this.state.fresh !== undefined
        ? (this.state.fresh !== this.prevLast ? this.state.fresh : -1)
        : this.prevCount >= 0 && count === this.prevCount + 1 && last !== this.prevLast ? last : -1;
    if (count !== this.prevCount || last !== this.prevLast) {
      if (fresh >= 0 && !this.opts.still) playStone();
      this.prevCount = count;
      this.prevLast = last;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < stones.length; i++) {
      const c = stones[i];
      if (!c) continue;
      const el = this.stone(c, i, i === fresh ? 'drop' : '');
      const num = numbers?.[i];
      if (num) {
        const label = document.createElement('span');
        label.className = 'num';
        label.textContent = String(num);
        el.append(label);
      }
      frag.append(el);
    }
    this.stonesEl.append(frag);

    this.el.classList.toggle('over', !!winLine?.length);
    if (winLine?.length) {
      // 朱砂线走在棋子下面，只在子与子之间露出；五颗子中心各点一粒朱砂
      const a = winLine[0];
      const b = winLine[winLine.length - 1];
      const ax = a % n, ay = Math.floor(a / n), bx = b % n, by = Math.floor(b / n);
      const dx = Math.sign(bx - ax) * 0.45;
      const dy = Math.sign(by - ay) * 0.45;
      const len = Math.hypot(bx - ax, by - ay) + 0.9;
      const ends = { x1: ax - dx, y1: ay - dy, x2: bx + dx, y2: by + dy };
      // 朱砂线下面再晕开一道淡淡的墨
      this.winG.append(
        s('line', { ...ends, class: 'win-bleed', filter: `url(#${this.uid}-bleed)` }),
        s('line', { ...ends, class: 'win-stroke', style: `--len:${len.toFixed(2)}` }),
      );
      const inLine = new Set(winLine);
      for (const el of this.stonesEl.children) if (inLine.has(Number((el as HTMLElement).dataset.i))) el.classList.add('in-line');
      winLine.forEach((i, k) => {
        const dot = document.createElement('span');
        dot.className = 'win-dot';
        dot.setAttribute('style', `${this.pos(i)};animation-delay:${(0.75 + k * 0.06).toFixed(2)}s`);
        this.marksEl.append(dot);
      });
    }

    for (const note of this.state.notes ?? []) {
      const m = document.createElement('span');
      m.className = note.kind === 'ring' ? 'note-ring' : note.kind === 'alt' ? 'note-ring alt' : `note-badge ${note.kind}`;
      m.setAttribute('style', this.pos(note.idx));
      if (note.label) {
        const t = document.createElement('i');
        t.textContent = note.label;
        m.append(t);
      }
      this.marksEl.append(m);
    }

    for (const t of this.state.taken ?? []) {
      if (stones[t.idx]) continue;
      this.marksEl.append(this.stone(t.color, t.idx, 'taken'));
    }
    const dead = new Set(this.state.dead ?? []);
    if (dead.size) for (const el of this.stonesEl.children) if (dead.has(Number((el as HTMLElement).dataset.i))) el.classList.add('dead');
    const terr = this.state.territory;
    if (terr) {
      for (let i = 0; i < terr.length; i++) {
        if (!terr[i] || (stones[i] && !dead.has(i))) continue;
        const m = document.createElement('span');
        m.className = `terr ${terr[i] === BLACK ? 'b' : 'w'}`;
        m.setAttribute('style', this.pos(i));
        this.marksEl.append(m);
      }
    }
    this.el.classList.toggle('picking', !!this.state.pick);
    const atari = new Set(this.state.atari ?? []);
    for (const el of this.stonesEl.children) {
      const i = Number((el as HTMLElement).dataset.i);
      if (atari.has(i)) el.classList.add('atari');
    }
    for (const i of this.state.libs ?? []) {
      if (stones[i]) continue;
      const m = document.createElement('span');
      m.className = 'lib-mark';
      m.setAttribute('style', this.pos(i));
      this.marksEl.append(m);
    }

    for (const i of this.state.banned ?? []) {
      if (stones[i]) continue;
      const m = document.createElement('span');
      m.className = 'ban-mark';
      m.setAttribute('style', this.pos(i));
      this.marksEl.append(m);
    }

    if (last >= 0 && stones[last] && !numbers && !winLine?.length && (this.state.keepLast || !this.state.notes?.length)) {
      const m = document.createElement('span');
      m.className = 'last-mark';
      m.setAttribute('style', this.pos(last));
      this.marksEl.append(m);
    }

    if (turn !== null) {
      if (this.ghost >= 0 && !stones[this.ghost]) {
        const x = this.ghost % n;
        const y = Math.floor(this.ghost / n);
        this.crossG.append(
          s('line', { x1: -0.5, y1: y, x2: n - 0.5, y2: y }),
          s('line', { x1: x, y1: -0.5, x2: x, y2: n - 0.5 }),
        );
        this.marksEl.append(this.stone(turn, this.ghost, 'ghost'));
      }
      if (this.hover >= 0 && this.hover !== this.ghost && !stones[this.hover]) {
        this.marksEl.append(this.stone(turn, this.hover, 'hover'));
      }
    }
    this.el.classList.toggle('playable', turn !== null);
  }

  private idxFromEvent(e: PointerEvent): number {
    // 按棋盘在屏幕上实际的位置和大小换算（放大、换页动画里的缩放都算进去）
    const r = this.svg.getBoundingClientRect();
    if (!r.width || !r.height) return -1;
    const n = this.size;
    const S = n - 1 + M * 2;
    const pt = { x: -M + ((e.clientX - r.left) / r.width) * S, y: -M + ((e.clientY - r.top) / r.height) * S };
    if (pt.x < -0.6 || pt.y < -0.6 || pt.x > n - 0.4 || pt.y > n - 0.4) return -1;
    const x = Math.min(n - 1, Math.max(0, Math.round(pt.x)));
    const y = Math.min(n - 1, Math.max(0, Math.round(pt.y)));
    return y * n + x;
  }

  private free(idx: number): boolean {
    if (idx < 0 || this.state.stones[idx]) return false;
    if (this.state.illegal?.includes(idx)) return false;
    return !(this.state.turn === BLACK && this.state.banned?.includes(idx));
  }

  private confirmOn(): boolean {
    return this.opts.confirm?.() ?? false;
  }

  private bindPointer(): void {
    const el = this.el;
    el.addEventListener('pointerdown', (e) => {
      if (this.state.pick && e.button === 0) {
        const idx = this.idxFromEvent(e);
        if (idx >= 0) this.opts.onPick?.(idx);
        e.preventDefault();
        return;
      }
      if (this.state.turn === null || e.button > 0) return;
      const idx = this.idxFromEvent(e);
      if (idx < 0) return;
      this.pressed = true;
      this.moved = false;
      this.downIdx = idx;
      this.ghostAtDown = this.ghost;
      el.setPointerCapture(e.pointerId);
      if (this.confirmOn() && e.pointerType !== 'mouse' && this.free(idx) && idx !== this.ghost) {
        this.setGhost(idx);
      }
      e.preventDefault();
    });

    el.addEventListener('pointermove', (e) => {
      if (this.state.turn === null) return;
      const idx = this.idxFromEvent(e);
      if (this.pressed) {
        if (idx !== this.downIdx) this.moved = true;
        if (this.confirmOn() && this.free(idx) && idx !== this.ghost && this.moved) this.setGhost(idx);
        return;
      }
      if (e.pointerType === 'mouse' && idx !== this.hover) {
        this.hover = this.free(idx) ? idx : -1;
        this.draw();
      }
    });

    el.addEventListener('pointerleave', () => {
      if (this.hover >= 0) {
        this.hover = -1;
        this.draw();
      }
    });

    const finish = (e: PointerEvent, cancelled: boolean) => {
      if (!this.pressed) return;
      this.pressed = false;
      if (cancelled || this.state.turn === null) return;
      const idx = this.idxFromEvent(e);
      // 空点却不能下：告诉外面一声（抖一下、说明原因），不然像是没点上
      if (!this.moved && idx >= 0 && idx === this.downIdx && !this.state.stones[idx] && !this.free(idx)) {
        this.opts.onReject?.(idx, this.state.illegal?.includes(idx) ? 'illegal' : 'banned');
        return;
      }
      if (!this.confirmOn()) {
        if (this.free(idx) && idx === this.downIdx) {
          this.hover = -1;
          this.opts.onPlay?.(idx);
        }
        return;
      }
      // 确认模式：点在已经存在的预览子上（且没有拖动）就是确认
      if (!this.moved && idx >= 0 && idx === this.ghostAtDown && idx === this.ghost) {
        this.commitGhost();
        return;
      }
      if (this.free(idx)) this.setGhost(idx);
    };
    el.addEventListener('pointerup', (e) => finish(e, false));
    el.addEventListener('pointercancel', (e) => finish(e, true));
  }
}

/** 根据棋谱的前 n 手算出棋盘 */
export function stonesFromMoves(moves: readonly number[], n: number, size: number): Uint8Array {
  const stones = new Uint8Array(size * size);
  for (let i = 0; i < n && i < moves.length; i++) stones[moves[i]] = i % 2 === 0 ? 1 : 2;
  return stones;
}

export function numbersFromMoves(moves: readonly number[], n: number, size: number): Int16Array {
  const nums = new Int16Array(size * size);
  for (let i = 0; i < n && i < moves.length; i++) nums[moves[i]] = i + 1;
  return nums;
}

/** 列表里的小棋盘：只画棋线和扁平棋子，很轻 */
/** 小棋盘缩略图；围棋有提子，传 stones（终局局面）代替按手数画 */
export function miniBoard(moves: readonly number[], size = 15, stones?: ArrayLike<number>): SVGSVGElement {
  const svg = s('svg', { viewBox: `-0.8 -0.8 ${size + 0.6} ${size + 0.6}`, class: 'mini-board', 'aria-hidden': 'true' });
  let d = '';
  for (let i = 0; i < size; i++) d += `M0 ${i}H${size - 1}M${i} 0V${size - 1}`;
  svg.append(
    s('rect', { x: -0.8, y: -0.8, width: size + 0.6, height: size + 0.6, class: 'mini-bg' }),
    s('path', { d, class: 'mini-grid' }),
  );
  if (stones) {
    for (let i = 0; i < size * size; i++) {
      if (stones[i]) svg.append(s('circle', { cx: i % size, cy: Math.floor(i / size), r: 0.46, class: stones[i] === BLACK ? 'mini-b' : 'mini-w' }));
    }
    return svg;
  }
  moves.forEach((m, i) => {
    svg.append(s('circle', { cx: m % size, cy: Math.floor(m / size), r: 0.46, class: i % 2 === 0 ? 'mini-b' : 'mini-w' }));
  });
  return svg;
}
