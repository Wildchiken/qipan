// 对局页面的通用外壳：人机、同屏、联机三种模式和棋谱回放都用它，
// 各模式只负责提供"现在是什么状态、有哪些按钮"（GameViewModel）。

import { BoardView, type BoardNote, numbersFromMoves, stonesFromMoves } from './board.ts';
import { nope } from './nope.ts';
import { h } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import { deeds } from './deeds.ts';
import { tabBar, type Tab } from './tabbar.ts';
import { getLang, t, toggleLang } from '../i18n.ts';
import { onSettingsChange, settings, updateSettings } from '../store/settings.ts';
import { SIZE, BLACK, coordName, type Color, type GameResult } from '../game/rules.ts';
import { playCapture, playJoin, playResult, playTick } from './sound.ts';
import { listRecords } from '../store/records.ts';
import { makeQr } from './qr.ts';
import { emptyState } from './empty.ts';
import { Finale } from './finale.ts';
import { prepareEnd, ridgeOf } from './peak.ts';

export interface PlayerLine {
  label: string;
  color: Color;
  /** 头像上的一个字 */
  avatar?: string;
  /** 名字下面一行小字（执黑 · 第 23 手） */
  sub?: string;
  /** 右侧状态（轮到你 / 思考中） */
  status?: string;
  presence?: 'online' | 'offline';
  active?: boolean;
  /** 是本机这一方（"轮到你"用朱砂色） */
  mine?: boolean;
  /** 计时：at 时刻还剩 ms 毫秒；running 表示正在走 */
  clock?: { ms: number; at: number; running: boolean } | null;
  /** 电脑正在想：头像上一个呼吸的墨点 */
  thinking?: boolean;
  /** 刚发的快捷短语（气泡） */
  bubble?: string | null;
  /** 吃子围棋：已吃 n / 目标，用对方棋子的颜色画小圆格 */
  tally?: { n: number; of: number; stone: Color; near?: boolean } | null;
}

/** 某一手之后的棋盘（围棋有提子，不能按手数直接摆） */
export interface Position {
  stones: Uint8Array;
  taken?: { idx: number; color: Color }[];
  atari?: number[];
  libs?: number[];
  /** 不能下的点（自杀、打劫） */
  illegal?: number[];
  /** 完整围棋数子：每个点算谁的、死子 */
  territory?: Uint8Array | null;
  dead?: readonly number[] | null;
}

/** 一组大按钮让玩家选（Swap2 选颜色） */
export interface ChoiceDef {
  id: string;
  label: string;
  sub: string;
  /** 按钮左边的小图：黑子、白子或 +2 */
  mark: 'black' | 'white' | 'plus';
  primary?: boolean;
  onClick: () => void;
}


export interface ActionDef {
  id: string;
  label: string;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
  icon?: IconName;
  /** 开关按钮（看气）：现在是开着的 */
  pressed?: boolean;
}

export interface Notice {
  text: string;
  actions?: ActionDef[];
  /** 不打断对局的小提示：文字和按钮排一行 */
  slim?: boolean;
  /** 这盘棋根本不在了：棋盘也不摆，只留这一句 */
  lost?: boolean;
  /** 出错（链接打不开、连不上）：画成统一的空状态，带一句毛笔字 */
  error?: string;
}

export interface GameViewModel {
  title: string;
  moves: readonly number[];
  result: GameResult | null;
  resultText?: string;
  resultSub?: string;
  /** 从谁的角度看结果（人机、联机里的本人）；同屏和观战不填 */
  perspective?: Color;
  /** 本机现在能不能落子 */
  canPlay: boolean;
  /** 该谁下（预览子的颜色） */
  turnColor: Color;
  top: PlayerLine;
  bottom: PlayerLine;
  actions: ActionDef[];
  endActions?: ActionDef[];
  /** 终局结果下面一行：和这一档电脑的战绩 */
  record?: string;
  /** 终局卡片（指出转折点）：元素由外面自己更新 */
  coach?: HTMLElement | null;
  /** 回看第 n 手时棋盘上的标注（败、荐） */
  notesAt?: (n: number) => BoardNote[] | null;
  notice?: Notice | null;
  share?: string | null;
  /** 外部要求放一个预览子（例如提示） */
  ghost?: number;
  /** 棋谱回放：一打开就停在第一手 */
  replay?: boolean;
  /** 浏览器标签上的标题；不给就是"标题 · 五子棋" */
  docTitle?: string;
  /** 标题下面一行小字（规则 · 时限） */
  subtitle?: string;
  /** 黑棋禁手点 */
  banned?: readonly number[] | null;
  /** 要玩家做选择（Swap2） */
  choices?: { text: string; help?: string; items: ChoiceDef[] } | null;
  /** 还没落子时棋谱条里的一句话；不给就写"每一手都记在这里" */
  startTip?: string;
  /** 棋盘下面的说明行：禁手图例、比分 */
  legend?: { ban?: boolean; score?: string } | null;
  /** 围棋：按手数算出棋盘；不给就按五子棋摆 */
  positionAt?: (n: number) => Position;
  /** 围棋提子后在棋盘上盖一下"提一子"的印（key 变了才盖） */
  stamp?: { key: number; text: string } | null;
  /** 预选点的一句提示（"这里能提掉白棋 3 子"） */
  ghostHint?: (idx: number) => string | null;
  /** 完整围棋点死子：点棋盘上的子切换死活 */
  onPick?: ((idx: number) => void) | null;
  /** 快捷短语 */
  phrases?: { items: { k: string; label: string }[]; onSay: (k: string) => void; disabled?: boolean } | null;
}

export class GameScreen {
  readonly el: HTMLElement;
  readonly board: BoardView;
  private vm: GameViewModel | null = null;
  /** 正在回看第几手（null 表示看最新局面） */
  private reviewAt: number | null = null;
  private reviewMoves = -1;
  private showNumbers = false;
  private copiedUntil = 0;
  private sharing = false;
  private sawLive = false;
  private joinedUntil = 0;
  private menuOpen = false;
  private stamped = false;
  private takeKey = -1;
  private finale: Finale | null = null;
  private finaleTimer = 0;
  private asking: { text: string; yes: string; onYes: () => void } | null = null;
  private readonly offSettings: () => void;

  private readonly titleEl = h('h1', { class: 'title' });
  private readonly subtitleEl = h('p', { class: 'bar-sub' });
  private readonly extraEl = h('div', { class: 'extra' });
  private clockTimer = 0;
  private readonly menuBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': '' });
  private readonly menuEl = h('div', { class: 'menu', role: 'menu' });
  private readonly topEl = h('section', { class: 'player top' });
  private readonly bottomEl = h('section', { class: 'player bottom' });
  private readonly confirmEl = h('div', { class: 'confirm-slot' });
  private readonly panelEl = h('div', { class: 'panel-stack' });
  private readonly stripEl = h('div', { class: 'strip' });
  private readonly stripList = h('div', { class: 'strip-list' });
  private readonly actionsEl = h('nav', { class: 'actions' });
  private readonly boardWrap = h('div', { class: 'board-wrap' });

  private readonly size: number;
  private shownHint = -1;
  private invite: HTMLElement | null = null;

  constructor(private readonly opts: { onPlay: (idx: number) => void; onBack: () => void; nav?: (path: string) => void; tab?: Tab | null; size?: number }) {
    this.size = opts.size ?? SIZE;
    this.board = new BoardView(this.size, {
      onPlay: (idx) => opts.onPlay(idx),
      onGhostChange: () => this.renderConfirm(),
      confirm: () => settings().confirm,
      onReject: (idx, why) => this.reject(idx, why),
      onPick: (idx) => this.vm?.onPick?.(idx),
    });
    this.boardWrap.append(this.board.el);
    // 下到一半翻看前面几手时点棋盘：先回到现在，不当成落子（否则点了像坏了一样）
    this.boardWrap.addEventListener('click', () => this.vm && !this.vm.result && this.reviewing && this.showMove(this.vm.moves.length));
    const back = h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => opts.onBack() } }, icon('back'));
    this.menuBtn.append(icon('more'));
    this.menuBtn.addEventListener('click', () => {
      this.menuOpen = !this.menuOpen;
      this.renderMenu();
    });
    this.el = h(
      'main',
      { class: 'game' },
      h('header', { class: 'bar' }, back, h('div', { class: 'bar-mid' }, this.titleEl, this.subtitleEl), h('div', { class: 'menu-wrap' }, this.menuBtn, this.menuEl)),
      h(
        'div',
        { class: 'game-body' },
        h('div', { class: 'board-col' }, this.topEl, this.boardWrap, this.bottomEl),
        h('div', { class: 'side-col' }, this.confirmEl, this.panelEl, this.stripEl, this.extraEl, this.actionsEl),
      ),
    );
    // 电脑宽度下左侧的主导航（手机上隐藏）
    if (opts.nav) this.el.append(tabBar(opts.tab === undefined ? 'play' : opts.tab, opts.nav));
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && this.board.ghostIndex >= 0) this.board.commitGhost();
      if (e.key === 'Escape' && this.menuOpen) {
        this.menuOpen = false;
        this.renderMenu();
      }
    });
    document.addEventListener('click', this.closeMenu, true);
    this.offSettings = onSettingsChange(() => {
      this.board.applyLook();
      if (!settings().confirm) this.board.setGhost(-1);
      this.renderConfirm();
      this.renderMenu();
    });
  }

  private readonly closeMenu = (e: MouseEvent) => {
    if (this.menuOpen && !(e.target as Element).closest?.('.menu-wrap')) {
      this.menuOpen = false;
      this.renderMenu();
    }
  };

  dispose(): void {
    clearInterval(this.clockTimer);
    clearTimeout(this.finaleTimer);
    this.finale?.release();
    document.removeEventListener('click', this.closeMenu, true);
    this.offSettings();
  }

  /** 五子连成：棋盘散去，五颗子原地长成一座山（看完可以回到棋盘） */
  private startFinale(vm: GameViewModel, from?: DOMRect[] | null): void {
    const line = vm.result?.line;
    if (this.finale) return;
    if (!line || !this.el.isConnected || !this.board.el.querySelector('.stones .st')) return this.el.classList.remove('settling');
    // 退场动画会把别的子淡掉，不影响五颗子的位置
    const f = new Finale({
      line,
      size: this.size,
      board: this.board.el,
      title: vm.resultText ?? '',
      ...this.finaleWords(vm),
      lost: vm.perspective !== undefined && vm.result!.winner !== vm.perspective,
      from,
      total: vm.moves.length,
      onWalk: (n) => this.showMove(n),
      onStay: (n) => {
        this.endFinale();
        this.lookAt(n);
      },
      onClose: () => this.endFinale(),
    });
    this.finale = f;
    this.el.append(f.el);
    this.el.classList.add('finishing');
    f.play();
  }

  private finaleWords(vm: GameViewModel): { sub: string; actions: ActionDef[]; note?: string } {
    return {
      sub: [vm.resultSub, vm.record].filter(Boolean).join(getLang() === 'zh' ? '，' : ' · '),
      actions: (vm.endActions ?? []).filter((a) => a.id !== 'delete'),
      note: vm.notice?.text,
    };
  }

  /** 下完以后再看一次那座山；棋谱的群山里点开的一盘，直接停在山上 */
  openFinale(from?: DOMRect[] | null): void {
    const vm = this.vm;
    if (!vm?.result?.line?.length) return this.el.classList.remove('finishing');
    this.showMove(vm.moves.length);
    // 页面往下滑过：先回到顶上，不然山尖被屏幕切掉；五颗子从刚才的位置滑过去
    if (!from && window.scrollY > 0) {
      from = ridgeOf(vm.result.line, this.size).five.map((i) => (this.board.el.querySelector(`.stones .st[data-i="${i}"]`) ?? this.board.el).getBoundingClientRect());
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    prepareEnd(this.board.el, vm.result.line, this.size, vm.moves);
    this.startFinale(vm, from);
  }

  private endFinale(): void {
    clearTimeout(this.finaleTimer);
    this.el.classList.remove('finishing', 'settling', 'walking');
    this.finale?.close();
    this.finale = null;
  }

  /** 在页面里问一句（不用系统弹窗，手机和微信里更可靠） */
  ask(text: string, yes: string, onYes: () => void): void {
    this.asking = { text, yes, onYes };
    this.renderPanels();
  }

  /** 断线了：刚才问的那句收掉，这时候点"确定"也送不出去 */
  unask(): void {
    if (!this.asking) return;
    this.asking = null;
    this.renderPanels();
  }

  /** 点到不能下的地方：棋盘轻轻一晃，棋盘上方说一句为什么 */
  private reject(idx: number, why: 'banned' | 'illegal'): void {
    const msg = why === 'banned' ? t('banNope') : this.vm?.ghostHint?.(idx) === t('goKo') ? t('goKo') : t('goSuicide');
    nope(this.boardWrap, msg);
  }

  render(vm: GameViewModel): void {
    if (!vm.result) {
      this.endFinale();
      this.stamped = false;
      this.sawLive = true;
    }
    this.vm = vm;
    if (this.finale) {
      const w = this.finaleWords(vm);
      this.finale.update(w.sub, w.actions, w.note);
    }
    if (vm.result) this.asking = null;
    if (vm.moves.length !== this.reviewMoves) {
      this.reviewAt = null;
      this.reviewMoves = vm.moves.length;
    }
    // 新标出来的提示在现在的局面上：正翻看前面几手的话先回来，不然看不到
    const ghost = vm.ghost ?? -1;
    if (ghost >= 0 && ghost !== this.shownHint) this.reviewAt = null;
    this.shownHint = ghost;
    this.boardWrap.classList.toggle('thinking', !vm.result && !!(vm.top.thinking || vm.bottom.thinking));
    this.titleEl.textContent = vm.title;
    this.subtitleEl.textContent = vm.subtitle ?? '';
    this.subtitleEl.hidden = !vm.subtitle;
    this.menuBtn.setAttribute('aria-label', t('more'));
    document.title = vm.docTitle ?? `${vm.title} · ${t('siteName')}`;
    this.renderPlayer(this.topEl, vm.top);
    this.renderPlayer(this.bottomEl, vm.bottom);
    this.renderBoard();
    if (vm.ghost !== undefined && vm.ghost >= 0 && vm.canPlay) this.board.setGhost(vm.ghost);
    this.renderConfirm();
    this.renderPanels();
    this.renderStrip();
    this.renderExtra();
    this.renderActions();
    this.renderMenu();
    this.syncClockTimer();
  }

  /** 有时钟在走就每 200 毫秒刷新一次读数 */
  private syncClockTimer(): void {
    const running = !!(this.vm?.top.clock?.running || this.vm?.bottom.clock?.running);
    if (running && !this.clockTimer) this.clockTimer = window.setInterval(() => this.updateClocks(), 200);
    if (!running && this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = 0;
    }
  }

  private updateClocks(): void {
    const vm = this.vm;
    if (!vm) return;
    for (const [el, p] of [[this.topEl, vm.top], [this.bottomEl, vm.bottom]] as const) {
      const c = el.querySelector<HTMLElement>('.clock');
      if (c && p.clock) this.paintClock(c, p.clock);
      // 自己的钟最后 10 秒，每过一秒响一声
      if (p.mine && p.clock?.running && !vm.result) {
        const sec = Math.ceil((p.clock.ms - (Date.now() - p.clock.at)) / 1000);
        if (sec >= 1 && sec <= 10 && sec !== this.tickSec) playTick(sec <= 3);
        this.tickSec = sec;
      }
    }
  }

  private tickSec = -1;

  private paintClock(el: HTMLElement, c: NonNullable<PlayerLine['clock']>): void {
    const ms = Math.max(0, c.running ? c.ms - (Date.now() - c.at) : c.ms);
    const total = Math.ceil(ms / 1000);
    const text = `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('low', ms < 20_000);
  }

  /** 棋盘下面的说明行（禁手图例、比分）和快捷短语 */
  private renderExtra(): void {
    const vm = this.vm;
    const parts: HTMLElement[] = [];
    const lg = vm?.legend;
    if (lg && (lg.ban || lg.score)) {
      parts.push(
        h(
          'div',
          { class: 'legend' },
          lg.ban ? h('span', { class: 'ban-legend' }, h('i', { class: 'ban-x', 'aria-hidden': 'true', text: '×' }), ` ${t('banLegend')}`) : h('span'),
          lg.score ? h('span', { class: 'score' }, h('small', { text: t('scoreLabel') }), lg.score) : null,
        ),
      );
    }
    const ph = vm?.phrases;
    if (ph && !vm?.result) {
      parts.push(
        h(
          'div',
          { class: 'phrases', role: 'group', 'aria-label': t('phrases') },
          ...ph.items.map((it) =>
            h('button', {
              type: 'button',
              class: 'phrase',
              'data-phrase': it.k,
              disabled: !!ph.disabled,
              text: it.label,
              on: { click: () => ph.onSay(it.k) },
            }),
          ),
        ),
      );
    }
    this.extraEl.replaceChildren(...parts);
    this.extraEl.hidden = parts.length === 0;
  }

  private get at(): number {
    return this.reviewAt ?? this.vm?.moves.length ?? 0;
  }

  private get reviewing(): boolean {
    return this.reviewAt !== null && !!this.vm && this.reviewAt < this.vm.moves.length;
  }

  /** 跳到第 n 手（复盘按钮、棋谱条都用它） */
  showMove(n: number): void {
    const total = this.vm?.moves.length ?? 0;
    const at = Math.max(0, Math.min(total, n));
    this.reviewAt = at === total ? null : at;
    this.renderBoard();
    this.renderConfirm();
    this.renderPanels();
    this.renderStrip();
  }

  /** 跳到第 n 手，并把棋盘滚回眼前（矮屏手机上终局时棋盘会被卷上去） */
  lookAt(n: number): void {
    this.showMove(n);
    const top = this.boardWrap.getBoundingClientRect().top;
    if (top < 0) window.scrollBy({ top: top - 12, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  private renderMenu(): void {
    this.menuEl.hidden = !this.menuOpen;
    this.menuBtn.setAttribute('aria-expanded', this.menuOpen ? 'true' : 'false');
    if (!this.menuOpen) return;
    const st = settings();
    const toggle = (label: string, on: boolean, flip: () => void) =>
      h(
        'button',
        { type: 'button', class: 'menu-item', role: 'menuitemcheckbox', 'aria-checked': on ? 'true' : 'false', on: { click: flip } },
        h('span', { text: label }),
        h('span', { class: on ? 'sw on' : 'sw', 'aria-hidden': 'true' }),
      );
    this.menuEl.replaceChildren(
      toggle(t('confirmMoves'), st.confirm, () => updateSettings({ confirm: !st.confirm })),
      toggle(t('sound'), st.sound, () => updateSettings({ sound: !st.sound })),
      toggle(t('showCoords'), st.coords, () => updateSettings({ coords: !st.coords })),
      h('button', {
        type: 'button',
        class: 'menu-item',
        role: 'menuitem',
        text: t('language'),
        on: { click: toggleLang },
      }),
    );
    if (this.opts.nav) {
      this.menuEl.append(h('button', { type: 'button', class: 'menu-item', role: 'menuitem', text: t('moreSettings'), on: { click: () => this.opts.nav?.('/me') } }));
    }
  }

  private renderPlayer(el: HTMLElement, p: PlayerLine): void {
    const black = p.color === BLACK;
    const av = h('span', { class: `avatar ${black ? 'b' : 'w'}${p.thinking ? ' thinking' : ''}`, 'aria-hidden': 'true', text: p.avatar ?? (black ? '黑' : '白') });
    if (p.presence) av.append(h('span', { class: `presence ${p.presence}`, title: t(p.presence) }));
    let clock: HTMLElement | null = null;
    if (p.clock) {
      clock = h('span', { class: p.clock.running ? 'clock running' : 'clock', role: 'timer' });
      this.paintClock(clock, p.clock);
    }
    let tally: HTMLElement | null = null;
    if (p.tally) {
      const tl = p.tally;
      const pips = h('span', { class: 'pips', 'aria-hidden': 'true' });
      for (let k = 0; k < tl.of; k++) pips.append(h('i', { class: k < tl.n ? `pip ${tl.stone === BLACK ? 'b' : 'w'}` : k === tl.n && tl.near ? 'pip need' : 'pip' }));
      tally = h(
        'span',
        { class: tl.near ? 'tally near' : 'tally' },
        h('span', { class: 'tally-text' }, t('captured'), ' ', h('b', { text: String(tl.n) }), ` / ${tl.of}`, tl.near ? ` · ${t('needOne')}` : ''),
        pips,
      );
    }
    el.replaceChildren(
      av,
      h('span', { class: 'who' }, h('span', { class: 'name', text: p.label }), h('span', { class: 'sub', text: p.sub ?? '' })),
      tally ?? h('span', { class: p.mine && p.active ? 'status urgent' : 'status', text: p.status ?? '' }),
      clock ?? '',
      p.bubble ? h('span', { class: 'say-bubble', role: 'status', text: p.bubble }) : '',
    );
    el.classList.toggle('active', !!p.active);
  }

  private renderBoard(): void {
    const vm = this.vm;
    if (!vm) return;
    const total = vm.moves.length;
    const at = this.at;
    const live = !this.reviewing && !vm.result;
    const pos = vm.positionAt?.(at);
    const stones = pos?.stones ?? stonesFromMoves(vm.moves, at, this.size);
    const last = at > 0 ? vm.moves[at - 1] : -1;
    this.board.update({
      stones,
      last,
      winLine: vm.result?.line && at === total ? vm.result.line : null,
      // 围棋有提子，第几手的号码会被后来的子盖住，不显示手数
      numbers: this.showNumbers && !pos ? numbersFromMoves(vm.moves, at, this.size) : null,
      turn: vm.canPlay && live ? vm.turnColor : null,
      banned: live ? vm.banned ?? null : null,
      illegal: pos?.illegal ?? null,
      atari: pos?.atari ?? null,
      libs: live ? pos?.libs ?? null : null,
      taken: pos?.taken ?? null,
      fresh: pos ? (this.reviewing ? -1 : last) : undefined,
      territory: pos?.territory ?? null,
      dead: pos?.dead ?? null,
      pick: !!vm.onPick && !this.reviewing,
      notes: vm.result ? vm.notesAt?.(at) ?? null : null,
    });
    const st = vm.stamp;
    if (st && st.key !== this.takeKey && !this.reviewing) {
      const first = this.takeKey === -1;
      this.takeKey = st.key;
      // 刚打开页面（恢复对局）不盖
      if (!first) {
        this.boardWrap.querySelector('.take-stamp')?.remove();
        const el = h('span', { class: 'take-stamp', 'aria-hidden': 'true', text: st.text });
        this.boardWrap.append(el);
        playCapture(pos?.taken?.length ?? 1);
        setTimeout(() => el.remove(), 1600);
      }
    } else if (!st) this.takeKey = -2;
  }

  private renderConfirm(): void {
    const vm = this.vm;
    this.confirmEl.replaceChildren();
    const g = this.board.ghostIndex;
    // 只有真的选了点才出确认条：它和棋谱条占同一个位置（手机上），不再常驻一行"点棋盘选位置"
    const on = !!vm && !vm.result && vm.canPlay && settings().confirm && !this.reviewing && g >= 0;
    this.el.classList.toggle('confirming', on);
    if (!on || !vm) return;
    const text = h('span', { class: 'confirm-text' });
    text.append(t('preselect'), ' ', h('b', { text: coordName(g, this.size) }), ` · ${t('confirmHint')}`);
    const hint = vm.ghostHint?.(g);
    if (hint) text.append(h('small', { class: 'ghost-hint', text: hint }));
    this.confirmEl.append(
      h(
        'div',
        { class: listRecords().length >= 5 ? 'confirm-bar compact' : 'confirm-bar' },
        text,
        h('button', {
          class: 'btn seal-btn',
          type: 'button',
          text: t('place'),
          disabled: g < 0,
          'data-action': 'place',
          on: { click: () => this.board.commitGhost() },
        }),
      ),
    );
  }

  private renderPanels(): void {
    const vm = this.vm;
    if (!vm) return;
    this.el.classList.toggle('lost', !!vm?.notice?.lost);
    const parts: HTMLElement[] = [];

    if (vm.share) {
      const url = vm.share;
      const input = h('input', { class: 'share-url', readonly: true, value: url, 'aria-label': t('shareTitle') });
      input.addEventListener('focus', () => input.select());
      const copied = Date.now() < this.copiedUntil;
      const copyBtn = h('button', {
        class: copied ? 'btn seal-btn copied' : 'btn seal-btn',
        type: 'button',
        text: copied ? `✓ ${t('copied')}` : t('copy'),
        on: {
          click: async () => {
            try {
              await navigator.clipboard.writeText(url);
            } catch {
              input.select();
              document.execCommand?.('copy');
            }
            this.copiedUntil = Date.now() + 2000;
            this.renderPanels();
            setTimeout(() => this.renderPanels(), 2100);
          },
        },
      });
      const row = h('div', { class: 'share-row' }, input, copyBtn);
      if (typeof navigator.share === 'function') {
        row.append(
          h('button', {
            class: 'btn line-btn',
            type: 'button',
            text: t('share'),
            on: { click: () => void navigator.share({ title: t('siteName'), text: t('shareText'), url }).catch(() => undefined) },
          }),
        );
      }
      // 朋友还没来，棋盘是空的：邀请就写在棋盘上，手机上不用往下翻才看见二维码
      const card = h(
        'div',
        { class: 'invite' },
        h('p', { class: 'card-title', text: t('shareTitle') }),
        row,
        // 当面下：对方手机扫一下就进来
        h('div', { class: 'share-qr' }, qrSvg(url), h('span', { class: 'muted', text: t('scanToJoin') })),
      );
      if (this.invite) this.invite.replaceWith(card);
      else this.boardWrap.append(card);
      this.invite = card;
    } else if (this.invite) {
      const card = this.invite;
      this.invite = null;
      card.classList.add('gone');
      setTimeout(() => card.remove(), 420);
    }
    // 等的人进来了：响一声、说一句
    if (this.sharing && !vm.share && !vm.result) {
      playJoin();
      parts.push(h('div', { class: 'card notice joined', role: 'status' }, h('p', { text: t('friendJoined') })));
      this.joinedUntil = Date.now() + 2600;
      setTimeout(() => this.renderPanels(), 2700);
    } else if (Date.now() < this.joinedUntil && !vm.result) {
      parts.push(h('div', { class: 'card notice joined', role: 'status' }, h('p', { text: t('friendJoined') })));
    }
    this.sharing = !!vm.share;

    if (this.asking) {
      const a = this.asking;
      const close = () => {
        this.asking = null;
        this.renderPanels();
      };
      parts.push(
        h(
          'div',
          { class: 'card ask', role: 'alertdialog' },
          h('p', { text: a.text }),
          this.buttons([
            {
              id: 'ask-yes',
              label: a.yes,
              primary: true,
              onClick: () => {
                close();
                a.onYes();
              },
            },
            { id: 'ask-no', label: t('cancel'), onClick: close },
          ]),
        ),
      );
    }

    if (vm.choices && !this.reviewing) {
      const c = vm.choices;
      parts.push(
        h(
          'section',
          { class: 'card choices', role: 'dialog', 'aria-label': c.text },
          h('p', { class: 'choices-text', text: c.text }),
          h(
            'div',
            { class: 'choice-list' },
            ...c.items.map((it) =>
              h(
                'button',
                {
                  type: 'button',
                  class: it.primary ? 'choice primary' : 'choice',
                  'data-choice': it.id,
                  on: { click: () => it.onClick() },
                },
                h('span', { class: `choice-mark ${it.mark}`, 'aria-hidden': 'true', text: it.mark === 'plus' ? '+2' : '' }),
                h('span', { class: 'choice-text' }, h('span', { class: 'choice-label', text: it.label }), h('span', { class: 'choice-sub', text: it.sub })),
              ),
            ),
          ),
          c.help ? h('p', { class: 'choices-help', text: c.help }) : null,
        ),
      );
    }

    if (vm.notice?.error) {
      const n = vm.notice;
      parts.push(emptyState({ brush: n.error!, text: n.text, compact: true, actions: n.actions?.map((a) => ({ label: a.label, primary: a.primary, onClick: a.onClick })) }));
    } else if (vm.notice) {
      parts.push(
        h(
          'div',
          { class: vm.notice.slim ? 'card notice slim' : 'card notice', role: 'status' },
          h('p', { text: vm.notice.text }),
          vm.notice.actions?.length ? this.buttons(vm.notice.actions) : null,
        ),
      );
    }

    if (vm.result) {
      // 只有在这个页面上刚下完才盖章、出声；重新打开一盘已经结束的棋不再演一遍
      const anim = !this.stamped && !vm.replay && this.sawLive;
      this.stamped = true;
      const five = !!vm.result.line?.length;
      if (anim && five) prepareEnd(this.board.el, vm.result.line!, this.size, vm.moves);
      // 结果只在山那一页写一次：这之前棋盘下面先空着，不写了又擦
      if (anim && five) this.el.classList.add('settling');
      if (anim && five) this.finaleTimer = window.setTimeout(() => this.vm && this.startFinale(this.vm), 1150);
      if (anim && !five) {
        // 矮屏手机放不下棋盘 + 结果 + 复盘条：平滑地把结果卷进来（只卷不够的那一截）
        setTimeout(() => {
          const end = this.panelEl.getBoundingClientRect().bottom;
          if (this.el.isConnected && end > innerHeight + 1) {
            window.scrollBy({ top: end - innerHeight + 8, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
          }
        }, 700);
      }
      if (anim) {
        const r = vm.result;
        const kind = r.winner === 0 ? 'draw' : vm.perspective === undefined || r.winner === vm.perspective ? 'win' : 'loss';
        // 连成五子：琴跟着那一笔墨走，低弦落在山长出来的那一刻（1150 毫秒）。终局那手的落子声先响完
        setTimeout(() => playResult(kind), kind === 'win' && r.line?.length ? 300 : 500);
      }
      parts.push(
        h(
          'section',
          { class: anim ? 'result anim' : 'result', role: 'status' },
          h(
            'div',
            { class: 'result-head' },
            h(
              'div',
              null,
              h('p', { class: 'result-title', text: vm.resultText ?? '' }),
              vm.resultSub ? h('p', { class: 'result-sub', text: vm.resultSub }) : null,
              vm.record ? h('p', { class: 'result-sub result-record', text: vm.record }) : null,
            ),
          ),
          vm.coach ?? null,
          vm.endActions?.length ? deeds(five ? [...vm.endActions, { id: 'see-mountain', label: t('seeMountain'), onClick: () => this.openFinale() }] : vm.endActions) : null,
        ),
      );
    }

    if (vm.result || this.reviewing) parts.push(this.reviewBar(vm));
    this.panelEl.replaceChildren(...parts);
    this.el.classList.toggle('ended', !!vm.result);
  }

  private reviewBar(vm: GameViewModel): HTMLElement {
    const total = vm.moves.length;
    const at = this.at;
    const btn = (name: IconName, title: string, n: number, off: boolean) =>
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': title, title, disabled: off, on: { click: () => this.showMove(n) } }, icon(name));
    return h(
      'div',
      { class: 'review-bar' },
      btn('first', t('first'), 0, at === 0),
      btn('prev', t('prev'), at - 1, at === 0),
      h('span', { class: 'review-pos', text: t('moveOf', { n: at, total }) }),
      btn('next', t('next'), at + 1, at === total),
      btn('last', t('last'), total, at === total),
    );
  }

  private renderStrip(): void {
    const vm = this.vm;
    if (!vm) return;
    const at = this.at;
    const items: HTMLElement[] = [h('span', { class: 'strip-label', text: t('moveList') })];
    vm.moves.forEach((m, i) => {
      items.push(
        h('button', {
          type: 'button',
          class: i + 1 === at ? 'mv cur' : 'mv',
          'aria-current': i + 1 === at ? 'step' : false,
          text: `${i + 1} ${m < 0 ? t('goPass') : coordName(m, this.size)}`,
          on: { click: () => this.showMove(i + 1) },
        }),
      );
    });
    // 还没落子时别摆一个孤零零的红色"1 …"，写清楚这里会出现什么
    if (!vm.moves.length && !vm.result) items.push(h('span', { class: 'mv empty', text: vm.startTip ?? t('stripEmpty') }));
    else if (!vm.result && !this.reviewing) items.push(h('span', { class: 'mv next', text: `${vm.moves.length + 1} …` }));
    // 同一个列表元素原地换内容：新建元素会从第 1 手开始画一帧再跳到当前手，每走一步就闪一下
    const list = this.stripList;
    list.replaceChildren(...items);
    const back = this.reviewing && !vm.result ? h('button', { type: 'button', class: 'chip back-now', text: t('backToNow'), on: { click: () => this.showMove(vm.moves.length) } }) : null;
    this.stripEl.replaceChildren(list, ...(back ? [back] : []));
    const cur = list.querySelector<HTMLElement>('.cur, .next');
    if (!cur) return;
    // 手机上是横向一条，电脑上是两列竖排：两个方向都把当前这一手滚到中间。
    // 当场设好（读 offsetLeft 会先排版），不等下一帧，画出来的第一帧就是对的位置
    const center = () => {
      list.scrollLeft = cur.offsetLeft - list.clientWidth / 2 + cur.clientWidth / 2;
      list.scrollTop = cur.offsetTop - list.clientHeight / 2 + cur.clientHeight / 2;
    };
    // 刚打开页面时列表还没挂到页面上（或在切换动画里还没排版），量不出位置：
    // 每帧画之前看一眼，量得出来的那一帧当场滚好，最多等一秒
    let tries = 0;
    const settle = () => {
      if (list.isConnected && list.clientWidth > 0) center();
      else if (tries++ < 60) requestAnimationFrame(settle);
    };
    settle();
  }

  private buttons(list: ActionDef[]): HTMLElement {
    return h(
      'div',
      { class: 'btn-row' },
      ...list.map((a) =>
        h('button', {
          class: a.primary ? 'btn seal-btn' : 'btn line-btn',
          type: 'button',
          'data-action': a.id,
          disabled: !!a.disabled,
          text: a.label,
          on: { click: () => a.onClick() },
        }),
      ),
    );
  }

  private renderActions(): void {
    const vm = this.vm;
    if (!vm) return;
    const numbers: ActionDef[] = vm.positionAt || vm.share ? [] : [
      {
        id: 'numbers',
        label: t('showNumbers'),
        icon: 'numbers',
        onClick: () => {
          this.showNumbers = !this.showNumbers;
          this.renderBoard();
          this.renderActions();
        },
      },
    ];
    const list: ActionDef[] = [...vm.actions, ...numbers];
    const pressed = (a: ActionDef) => (a.id === 'numbers' ? this.showNumbers : a.pressed);
    this.actionsEl.setAttribute('aria-label', t('gameActions'));
    this.actionsEl.replaceChildren(
      ...list.map((a) =>
        h(
          'button',
          {
            type: 'button',
            class: pressed(a) ? 'act on' : 'act',
            'data-action': a.id,
            disabled: !!a.disabled,
            'aria-pressed': pressed(a) === undefined ? false : pressed(a) ? 'true' : 'false',
            on: { click: () => a.onClick() },
          },
          icon(a.icon ?? 'list'),
          h('span', { text: a.label }),
        ),
      ),
    );
  }
}

/** 链接的二维码（SVG，一格一个小方块，深浅色跟着主题走） */
function qrSvg(text: string): SVGSVGElement {
  const code = makeQr(text);
  const q = 4;
  const n = code.size + q * 2;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
  svg.setAttribute('class', 'qr');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('scanToJoin'));
  let d = '';
  for (let r = 0; r < code.size; r++) for (let c = 0; c < code.size; c++) if (code.modules[r][c]) d += `M${c + q} ${r + q}h1v1h-1z`;
  svg.innerHTML = `<rect width="${n}" height="${n}" class="qr-bg"/><path d="${d}" class="qr-fg"/>`;
  return svg;
}
