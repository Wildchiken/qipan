// 首页：一幅画。山是和电脑下：山脊上六处落脚点是电脑的六级，棋子停在哪一级就是哪一级，点山或点"和电脑下"开局；
// 江上的船是快速匹配，亭子是约朋友，棋墩是同屏双人，水里的棋盘是 AI 分析（画在 src/ui/picture.ts）。
// 点哪处就走近哪处：要先选几样的，在画旁边选（/?at=match、/?at=friend、/go?at=friend、/go/capture），不用选的直接进去。
// 五子棋（/）和围棋（/go）是同一页，换棋种、走近、退回都不重建页面（main.ts 直接叫 turn）。

import { playNotch } from './sound.ts';
import { h } from './dom.ts';
import { icon, type IconName } from './icons.ts';
import { tabBar } from './tabbar.ts';
import { goHome, segmented, store } from './controls.ts';
import { isWide, ridgeAt } from './peak.ts';
import { LEVEL_COUNT, hillAt, stoneAt } from './seat.ts';
import { Picture, pictureOf, type Place } from './picture.ts';
import { listRecords } from '../store/records.ts';
import { getLang, levelName, t, toggleLang } from '../i18n.ts';
import { SIZE, replay, type Rule } from '../game/rules.ts';
import { loadAISettings, saveAISettings, startNewAIGame, type AISettings, type ColorChoice } from '../modes/ai-mode.ts';
import { keepOrNewLocalGame } from '../modes/local-mode.ts';
import { newRoomId } from '../modes/online-mode.ts';
import { readJSON, type Navigate, type Screen } from '../modes/types.ts';
import { savedMatchTc, tcLabel } from './match.ts';
import type { MatchTc } from '../modes/matcher.ts';
import { TIME_CONTROLS } from '../shared/protocol.ts';
import { DEFAULT_GO, FULL_SIZES, GO_SIZES, GO_TARGETS } from '../go/rules.ts';
import type { GoLevel } from '../go/ai.ts';
import type { FullLevel } from '../go/katago/engine.ts';
import { loadGoSettings, saveGoSettings, keepOrNewGoLocal, startNewGoGame, unfinishedGo, type GoSettings } from '../go/go-mode.ts';
import { fullLevelName, goLevelName } from '../go/view.ts';

export type HomeKind = 'gomoku' | 'go' | 'capture';

const FRIEND_CFG_KEY = 'qipan.friend.cfg';
const MATCH_TC_KEY = 'qipan.match.tc';
/** 不用先选什么的几处：走到跟前就进去，走这么久 */
const WALK_MS = 700;
/** 山顶那一级是第几处 */
const TOP = LEVEL_COUNT - 1;

interface Unfinished {
  path: string;
  n: number;
}

/** 本机有没有没下完的对局（电脑优先，其次同屏） */
function unfinishedGomoku(): Unfinished | null {
  const ai = readJSON<{ moves: number[]; resigned: boolean; level: number; rule?: Rule }>('qipan.ai.game');
  try {
    if (ai?.moves?.length && !ai.resigned && !replay(ai.moves, SIZE, ai.rule).result) {
      return {
        path: '/ai',
        n: ai.moves.length + 1,
      };
    }
  } catch {
    // 存档坏了就当没有
  }
  const local = readJSON<{ moves: number[] }>('qipan.local.game');
  try {
    if (local?.moves?.length && !replay(local.moves).result) {
      return { path: '/local', n: local.moves.length + 1 };
    }
  } catch {
    // 同上
  }
  return null;
}

/** 围棋、吃子没下完的（电脑优先，其次同屏） */
function unfinishedStones(full: boolean): Unfinished | null {
  for (const kind of ['ai', 'local'] as const) {
    const u = unfinishedGo(kind, full);
    if (u) return { path: `/go/${full ? 'full/' : ''}${kind}`, n: u.moves.length + 1 };
  }
  return null;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 这个地址是首页的哪一种棋；不是首页就是 null */
export function homeKind(path: string): HomeKind | null {
  return path === '/' ? 'gomoku' : path === '/go' ? 'go' : path === '/go/capture' ? 'capture' : null;
}

/** 棋子停在山脊的第几处（从 0 起）：上次选的难度 */
export const savedSeat = (kind: HomeKind): number => (kind === 'gomoku' ? loadAISettings().level : loadGoSettings().fullLevel) - 1;

interface FriendCfg {
  tc: MatchTc;
  goTc: MatchTc;
  rule: Rule;
  color: ColorChoice;
}

export class HomeScreen implements Screen {
  private ai: AISettings = loadAISettings();
  private go: GoSettings = loadGoSettings();
  /** 五子棋和围棋各记各的时限 */
  private friendCfg: FriendCfg = { tc: 'none', goTc: 'none', rule: 'free', color: 'random', ...readJSON<FriendCfg>(FRIEND_CFG_KEY) };
  private matchTc: MatchTc = savedMatchTc();
  private kind: HomeKind = 'gomoku';
  /** 围棋电脑还没下载过：第一次点之前先说清要下多少 */
  private needDownload = false;

  private readonly pic = new Picture(null, (p) => this.pick(p));
  private readonly stone = h('span', { class: 'st b ridge-stone wander', 'aria-hidden': 'true' });
  private readonly levelBtns = Array.from({ length: LEVEL_COUNT }, (_, i) => i + 1).map((n) =>
    h('button', { type: 'button', class: 'level', role: 'radio', 'data-level': n, on: { click: () => this.setLevel(n), keydown: (e: KeyboardEvent) => this.levelKey(e, n) } }),
  );
  private readonly dots = this.levelBtns.map(() => h('i', { class: 'dot' }));
  private readonly lanes = this.levelBtns.map((b) => h('div', { class: 'lane' }, b));
  private readonly ridge = h('div', { class: 'ridge', role: 'radiogroup' }, ...this.dots, ...this.lanes);
  private readonly slope = h('div', { class: 'slope', on: { click: () => this.start() } });
  private readonly brand = h('h1', { class: 'brand' });
  private readonly tabs = (['gomoku', 'go'] as const).map((g) => h('button', { type: 'button', class: 'game-tab', 'data-game': g, on: { click: () => goHome(g, this.nav) } }));
  private readonly games = h('nav', { class: 'games' }, ...this.tabs, h('span', { class: 'games-mark', 'aria-hidden': 'true' }, h('i', { class: 'pst' })));
  private readonly startBtn = h('button', { type: 'button', class: 'home-start', 'data-action': 'start-ai', on: { click: () => this.start() } });
  private readonly levelText = h('span', { 'aria-hidden': 'true' });
  private readonly option = h('button', { type: 'button', class: 'pick', on: { click: () => this.nextOption() } });
  private readonly ruleBtn = h('button', { type: 'button', class: 'pick', 'data-action': 'rule', on: { click: () => this.nextRule() } });
  private readonly more = h('div', { class: 'begin-more' });
  private readonly begin = h('section', { class: 'begin' }, this.startBtn, h('div', { class: 'begin-row' }, this.levelText, this.option, this.ruleBtn), this.more);
  private readonly lang = h('button', { type: 'button', class: 'lang', on: { click: toggleLang } });
  private readonly away = h('button', { type: 'button', class: 'icon-btn away', on: { click: () => this.retreat() } }, icon('back'));
  private bar: HTMLElement;
  private beside: HTMLElement | null = null;
  readonly el = h('main', { class: 'page home' }, this.pic.el, this.away);

  /** 棋子此刻在山脊的第几处（0 是山脚那一级） */
  private v = 0;
  private raf = 0;
  private walking = 0;
  /** 山摆在屏幕哪里 */
  private hill = { y: 0, w: 1, h: 1 };
  private readonly onResize = (): void => this.layout();
  private readonly onEsc = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.el.classList.contains('in')) this.retreat();
  };

  constructor(
    private readonly nav: Navigate,
    kind: HomeKind,
    search = '',
  ) {
    this.bar = tabBar('play', nav);
    this.el.append(this.bar);
    this.pic.el.append(this.slope, this.ridge, this.brand, this.games, this.begin, this.lang, this.stone);
    pictureOf.set(this.el, this.pic);
    this.bindRidge();
    this.v = this.homeLevel(kind) - 1;
    this.turn(kind, search, true);
    addEventListener('resize', this.onResize);
    addEventListener('keydown', this.onEsc);
    if ('caches' in window) {
      caches.has('qipan-engine').then(
        (has) => {
          this.needDownload = !has;
          this.words();
        },
        () => undefined,
      );
    }
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.walking);
    removeEventListener('resize', this.onResize);
    removeEventListener('keydown', this.onEsc);
  }

  rerender(): void {
    const bar = tabBar('play', this.nav);
    this.bar.replaceWith(bar);
    this.bar = bar;
    this.words();
    if (this.beside) this.openBeside(true);
  }

  /** 换棋种、走近、退回：都在这一页里变。now 是页面刚建好，不放动画 */
  turn(kind: HomeKind, search: string, now = false): void {
    clearTimeout(this.walking);
    this.kind = kind;
    store('qipan.lastGame', kind === 'gomoku' ? 'gomoku' : 'go');
    const want = new URLSearchParams(search).get('at');
    const at: Place | null = kind === 'capture' ? 'capture' : want === 'friend' || (want === 'match' && kind === 'gomoku') ? want : null;
    if (now) this.pic.el.classList.add('still');
    this.pic.setGo(kind !== 'gomoku');
    this.words();
    this.glide(this.homeLevel(kind) - 1, now);
    this.beside?.remove();
    this.beside = null;
    if (at) {
      this.approach(at, true, now);
      this.at = at;
      this.openBeside(now);
    } else this.stepBack();
    if (now) requestAnimationFrame(() => this.pic.el.classList.remove('still'));
  }

  private at: Place | null = null;

  private approach(at: Place, panel: boolean, now = false): void {
    this.pic.come(at, panel, now);
    this.el.classList.add('in');
    this.bar.inert = true;
  }

  private stepBack(): void {
    this.at = null;
    this.pic.leave();
    this.el.classList.remove('in');
    this.bar.inert = false;
  }

  /** 左上角的返回、Esc：还在走就停下退回，已经在跟前就回到整幅画 */
  private retreat(): void {
    if (this.at) return this.nav(this.kind === 'gomoku' ? '/' : '/go');
    clearTimeout(this.walking);
    this.stepBack();
    this.onPeak(true);
  }

  /** 走近、退回时山也跟着隐去、回来（main.ts 接上） */
  onPeak: (home: boolean) => void = () => undefined;

  // ---------- 山脊 ----------

  private homeLevel(kind: HomeKind): number {
    return kind === 'gomoku' ? this.ai.level : this.go.fullLevel;
  }

  private name(n: number): string {
    return this.kind === 'gomoku' ? levelName(n) : fullLevelName(n);
  }

  private setLevel(n: number): void {
    if (this.kind === 'gomoku') this.setAI({ level: n });
    else this.setGo({ fullLevel: n as FullLevel });
    this.mark(n, true);
    this.levelText.textContent = t('homeLevel', { name: this.name(n) });
    this.glide(n - 1);
  }

  /** tap：是人在换，出一声 */
  private mark(n: number, tap = false): void {
    if (tap && this.levelBtns[n - 1].getAttribute('aria-checked') !== 'true') playNotch(n - 1);
    this.levelBtns.forEach((b, i) => {
      const on = i === n - 1;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      this.dots[i].classList.toggle('on', on);
    });
  }

  private levelKey(e: KeyboardEvent, n: number): void {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const next = clamp(n + d, 1, LEVEL_COUNT);
    this.setLevel(next);
    this.levelBtns[next - 1].focus();
  }

  /** 山脊上第 v 处在屏幕哪里 */
  private xy(v: number): [number, number] {
    const [x, y] = ridgeAt(v, isWide());
    return [x * this.hill.w, this.hill.y + y * this.hill.h];
  }

  private put(v: number): void {
    this.v = v;
    const [x, y] = this.xy(v);
    Object.assign(this.stone.style, { left: `${x.toFixed(1)}px`, top: `${y.toFixed(1)}px` });
    this.stone.style.setProperty('--r', `${(v * 74).toFixed(1)}deg`);
  }

  /** 沿着山脊走过去，不抄近路；走到一半又点了别处，就从此刻的位置接着走 */
  private glide(to: number, now = false): void {
    cancelAnimationFrame(this.raf);
    if (now || calm() || Math.abs(to - this.v) < 0.001) return this.put(to);
    const from = this.v;
    const t0 = performance.now();
    const step = (at: number) => {
      const k = clamp((at - t0) / 420, 0, 1);
      this.put(from + (to - from) * (1 - (1 - k) ** 3));
      if (k < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  /** 山脊整条都能点：点、字、两点之间，棋子都走到最近的那一级。棋子只管选难度，拖到哪儿都不会开局 */
  private bindRidge(): void {
    const world = this.pic.el;
    let held: { x: number; y: number; moved: boolean } | null = null;
    let down: { x: number; y: number; i: number } | null = null;
    const nearest = (x: number, y: number): [number, number] => {
      let best = 0;
      let d = Infinity;
      for (let i = -0.2; i <= TOP + 0.201; i += 0.04) {
        const [a, b] = this.xy(clamp(i, -0.2, TOP + 0.2));
        const k = Math.hypot(x - a, y - b);
        if (k < d) [d, best] = [k, i];
      }
      return [clamp(best, 0, TOP), d];
    };
    const free = (e: PointerEvent) => !(e.target as Element).closest('button, .ridge-stone, .slope');
    const aim = (e: PointerEvent): number => {
      const b = (e.target as Element).closest<HTMLButtonElement>('.level');
      if (b) return this.levelBtns.indexOf(b);
      if (!free(e)) return -1;
      const [v, d] = nearest(e.clientX, e.clientY);
      return d < (e.pointerType === 'touch' ? 30 : 24) ? Math.round(v) : -1;
    };
    const show = (i: number, press = false) => {
      world.classList.toggle('onridge', i >= 0);
      this.dots.forEach((d, k) => {
        d.classList.toggle('close', k === i);
        d.classList.toggle('down', k === i && press);
      });
      this.levelBtns.forEach((b, k) => b.classList.toggle('close', k === i));
    };
    world.addEventListener('pointermove', (e) => !held && e.pointerType === 'mouse' && show(aim(e), e.buttons > 0));
    world.addEventListener('pointerleave', () => show(-1));
    world.addEventListener('pointerdown', (e) => {
      const i = aim(e);
      down = { x: e.clientX, y: e.clientY, i: free(e) && e.button === 0 ? i : -1 };
      show(i, true);
    });
    world.addEventListener('pointercancel', () => {
      down = null;
      show(-1);
    });
    world.addEventListener('pointerup', (e) => {
      show(e.pointerType === 'mouse' ? aim(e) : -1);
      if (down && down.i >= 0 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 12) this.setLevel(down.i + 1);
      down = null;
    });

    const st = this.stone;
    st.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      held = { x: e.clientX, y: e.clientY, moved: false };
      cancelAnimationFrame(this.raf);
      st.setPointerCapture(e.pointerId);
      st.classList.add('held');
    });
    st.addEventListener('pointermove', (e) => {
      if (!held || (!held.moved && Math.hypot(e.clientX - held.x, e.clientY - held.y) < 6)) return;
      held.moved = true;
      const [v] = nearest(e.clientX, e.clientY);
      this.put(v);
      this.mark(Math.round(v) + 1, true);
    });
    const drop = () => {
      if (!held) return;
      const { moved } = held;
      held = null;
      st.classList.remove('held');
      this.setLevel(Math.round(this.v) + 1);
      if (moved) return;
      // 点一下棋子：指给你看从哪开局
      this.startBtn.classList.remove('tip');
      void this.startBtn.offsetWidth;
      this.startBtn.classList.add('tip');
    };
    st.addEventListener('pointerup', drop);
    st.addEventListener('pointercancel', drop);
  }

  // ---------- 开局 ----------

  private setAI(patch: Partial<AISettings>): void {
    this.ai = { ...this.ai, ...patch };
    saveAISettings(this.ai);
  }

  private setGo(patch: Partial<GoSettings>): void {
    this.go = { ...this.go, ...patch };
    saveGoSettings(this.go);
  }

  private start(): void {
    if (this.kind === 'gomoku') {
      startNewAIGame(this.ai);
      return this.nav('/ai');
    }
    const full = this.kind === 'go';
    startNewGoGame('ai', this.go, full);
    this.nav(full ? '/go/full/ai' : '/go/ai');
  }

  private startLocal(): void {
    if (this.kind === 'gomoku') {
      keepOrNewLocalGame();
      return this.nav('/local');
    }
    const full = this.kind === 'go';
    keepOrNewGoLocal(this.go, full);
    this.nav(full ? '/go/full/local' : '/go/local');
  }

  private invite(): void {
    if (this.kind === 'gomoku') {
      const cfg = this.friendCfg;
      const q = new URLSearchParams({ tc: cfg.tc, rule: cfg.rule });
      if (cfg.rule === 'free') q.set('c', this.friendCfg.color);
      // 顶替"走近亭子"那一步：从房间返回就是整幅画
      return this.nav(`/r/${newRoomId()}?${q.toString()}`, true);
    }
    const full = this.kind === 'go';
    if (full) this.setGo({ played: true });
    // 吃子练习几分钟就完，不设时限
    const q = new URLSearchParams({ game: 'go', size: String(full ? this.go.fullSize : this.go.size), target: String(full ? 0 : this.go.target), c: full ? this.friendCfg.color : 'random', tc: full ? this.friendCfg.goTc : 'none' });
    this.nav(`/r/${newRoomId()}?${q.toString()}`, full);
  }

  /** 点了画里的一处 */
  private pick(p: Place): void {
    if (this.el.classList.contains('in')) return;
    if (p === 'capture') return this.nav('/go/capture');
    if (p === 'match' || p === 'friend') return this.nav(`${this.kind === 'gomoku' ? '/' : '/go'}?at=${p}`);
    this.approach(p, false);
    this.onPeak(false);
    const enter = () => (p === 'local' ? this.startLocal() : this.nav(this.kind === 'gomoku' ? '/analyze' : '/go/analyze'));
    this.walking = window.setTimeout(enter, calm() ? 0 : WALK_MS);
  }

  // ---------- 走近以后，在画旁边选几样 ----------

  private tcOptions(untimedFirst: boolean): { value: MatchTc; text: string }[] {
    const list: MatchTc[] = untimedFirst ? ['none', ...TIME_CONTROLS] : [...TIME_CONTROLS, 'none'];
    return list.map((v) => ({ value: v, text: tcLabel(v) }));
  }

  private openBeside(now: boolean): void {
    this.beside?.remove();
    const fields = h('div', { class: 'setup' });
    const [title, rows, go, more] = this.choices(() => fill());
    const fill = () => fields.replaceChildren(...rows().filter((e): e is HTMLElement => !!e));
    fill();
    const btn = h('button', { type: 'button', class: 'btn seal-btn wide', 'data-action': go.id, text: go.text, on: { click: go.onClick } });
    this.beside = h('section', { class: now ? 'by-pic still' : 'by-pic', role: 'group', 'aria-label': title }, h('h2', { text: title }), fields, btn, more ? h('div', { class: 'by-more tools' }, ...more) : null);
    this.el.append(this.beside);
    btn.focus({ preventScroll: true });
  }

  private choices(refill: () => void): [title: string, rows: () => (HTMLElement | null)[], go: { id: string; text: string; onClick: () => void }, more?: HTMLElement[]] {
    if (this.at === 'match') {
      const rows = () => [
        segmented(t('timeControl'), 'tcs', this.tcOptions(false), this.matchTc, (v) => {
          this.matchTc = v;
          store(MATCH_TC_KEY, v);
        }),
        h('p', { class: 'setup-note', text: `${t('renjuNote')}${getLang() === 'zh' ? '' : ' '}${t('ratedNote')}` }),
        h(
          'button',
          {
            type: 'button',
            class: 'aside practice',
            'data-action': 'practice',
            on: {
              click: () => {
                this.setAI({ rule: 'renju' });
                this.start();
              },
            },
          },
          t('practiceRenju'),
          icon('arrow'),
        ),
      ];
      return [t('quickMatch'), rows, { id: 'start-match', text: t('startMatch'), onClick: () => this.nav(`/match?tc=${encodeURIComponent(this.matchTc)}`, true) }];
    }
    if (this.at === 'friend') {
      const setCfg = (patch: Partial<typeof this.friendCfg>) => {
        this.friendCfg = { ...this.friendCfg, ...patch };
        store(FRIEND_CFG_KEY, this.friendCfg);
      };
      const colors: { value: ColorChoice; text: string }[] = [
        { value: 'random', text: t('random') },
        { value: 'black', text: t('blackFirst') },
        { value: 'white', text: t('white') },
      ];
      const color = () =>
        segmented(t('yourColor'), 'colors', colors, this.friendCfg.color, (v) => setCfg({ color: v }));
      const go = () => [
        segmented(t('goBoardSize'), 'sizes', FULL_SIZES.map((n) => ({ value: n as number, text: t('goSizeName', { n }) })), this.go.fullSize as number, (v) => {
          this.setGo({ fullSize: v as GoSettings['fullSize'] });
          this.words();
        }),
        segmented(t('timeControl'), 'tcs', this.tcOptions(true), this.friendCfg.goTc, (v) => setCfg({ goTc: v })),
        color(),
      ];
      const gomoku = () => [
        segmented<Rule>(t('ruleLabel'), 'rules', [{ value: 'free', text: t('ruleFree') }, { value: 'renju', text: t('ruleRenju') }], this.friendCfg.rule, (v) => {
          setCfg({ rule: v });
          // 换规则：执黑执白那一行跟着换（禁手规则不能选颜色）
          refill();
        }),
        segmented(t('timeControl'), 'tcs', this.tcOptions(true), this.friendCfg.tc, (v) => setCfg({ tc: v })),
        this.friendCfg.rule === 'free'
          ? color()
          : h('p', { class: 'setup-note', text: t('renjuNote') }),
      ];
      return [t('playFriend'), this.kind === 'gomoku' ? gomoku : go, { id: 'create-room', text: t('createLink'), onClick: () => this.invite() }];
    }
    const word = (text: string, mode: string, onClick: () => void) => h('button', { type: 'button', class: 'tool', 'data-mode': mode, on: { click: onClick } }, icon(({ resume: 'next', friend: 'people', local: 'play', lessons: 'book', rules: 'list' } as Record<string, IconName>)[mode] ?? 'arrow'), h('span', { text }));
    const u = unfinishedStones(false);
    const rows = () => [
      h('p', { class: 'setup-note', text: t('goHowShort') }),
      segmented(t('level'), 'levels', [1, 2, 3].map((n) => ({ value: n, text: goLevelName(n) })), this.go.level as number, (v) => this.setGo({ level: v as GoLevel })),
      segmented(t('goBoardSize'), 'sizes', GO_SIZES.map((n) => ({ value: n as number, text: t('goSizeName', { n }) })), this.go.size as number, (v) => this.setGo({ size: v as GoSettings['size'] })),
      segmented(t('goTarget'), 'targets', GO_TARGETS.map((n) => ({ value: n as number, text: t('goTargetName', { n }) })), this.go.target as number, (v) => {
        this.setGo({ target: v as GoSettings['target'] });
        this.words();
      }),
    ];
    return [
      t('goPlayCapture'),
      rows,
      { id: 'start-ai', text: t('playAI'), onClick: () => this.start() },
      [
        ...(u ? [word(this.resumeText(u.n), 'resume', () => this.nav(u.path))] : []),
        word(t('homeFriend'), 'friend', () => this.invite()),
        word(t('playLocal'), 'local', () => this.startLocal()),
        word(t('goLessonsLink'), 'lessons', () => this.nav('/learn/go/1')),
        word(t('goRulesLink'), 'rules', () => this.nav('/rules/go')),
      ],
    ];
  }

  // ---------- 字和位置 ----------

  private resumeText(n: number): string {
    return `${t('resume')}${getLang() === 'zh' ? '，' : ', '}${t('moveNo', { n })}`;
  }

  /** 接着下没下完的；没有就按来过没有，给一条最该走的路 */
  private aside(): HTMLElement | null {
    const word = (text: string, action: string, onClick: () => void) => h('button', { type: 'button', class: 'aside', 'data-action': action, on: { click: onClick } }, text, icon('arrow'));
    const full = this.kind !== 'gomoku';
    const u = full ? unfinishedStones(true) : unfinishedGomoku();
    if (u) return word(this.resumeText(u.n), 'resume', () => this.nav(u.path));
    const recs = listRecords();
    if (!full) return recs.some((r) => r.game !== 'go') ? null : word(t('homeLearn'), 'lessons', () => this.nav('/learn/gomoku/1'));
    if (this.go.played || recs.some((r) => r.go?.target === 0)) return null;
    if (!recs.some((r) => r.go?.target)) return word(t('goFirst'), 'first-capture', () => this.nav('/go/capture'));
    // 玩过吃子的，下一步是 9 路围棋和最容易的电脑
    return word(t('goNext'), 'first-go', () => {
      startNewGoGame('ai', { ...this.go, ...DEFAULT_GO, level: 1, fullSize: 9, fullLevel: 1 }, true);
      this.nav('/go/full/ai');
    });
  }

  /** 五子棋：执黑 → 执白 → 随机，山上的棋子跟着变色；围棋：9 → 13 → 19 路 */
  private nextOption(): void {
    if (this.kind === 'gomoku') this.setAI({ color: ({ black: 'white', white: 'random', random: 'black' } as const)[this.ai.color] });
    else this.setGo({ fullSize: FULL_SIZES[(FULL_SIZES.indexOf(this.go.fullSize) + 1) % FULL_SIZES.length] });
    this.words();
  }

  /** 五子棋：自由规则 ↔ 职业规则 */
  private nextRule(): void {
    this.setAI({ rule: this.ai.rule === 'renju' ? 'free' : 'renju' });
    this.words();
  }

  private words(): void {
    const zh = getLang() === 'zh';
    const go = this.kind !== 'gomoku';
    const level = this.homeLevel(this.kind);
    this.brand.textContent = t('siteName');
    this.lang.textContent = t('language');
    this.away.setAttribute('aria-label', t('back'));
    this.games.setAttribute('aria-label', t('gameSwitch'));
    this.ridge.setAttribute('aria-label', t('level'));
    [t('gameGomoku'), t('gameGo')].forEach((text, i) => {
      this.tabs[i].textContent = text;
      if (go === !!i) this.tabs[i].setAttribute('aria-current', 'page');
      else this.tabs[i].removeAttribute('aria-current');
    });
    this.levelBtns.forEach((b, i) => (b.textContent = this.name(i + 1)));
    this.mark(level);
    this.startBtn.textContent = t('playAI');
    this.levelText.textContent = t('homeLevel', { name: this.name(level) });
    const { color } = this.ai;
    const white = !go && color === 'white';
    this.stone.classList.toggle('w', white);
    this.stone.classList.toggle('b', !white);
    this.option.dataset.action = go ? 'size' : 'color';
    this.option.title = go ? t('goBoardSize') : t('yourColor');
    if (go) this.option.replaceChildren(t('goSizeName', { n: this.go.fullSize }));
    else this.option.replaceChildren(...(color === 'random' ? [] : [h('i', { class: white ? 'pst w' : 'pst' })]), t(color === 'black' ? 'colorShortBlack' : white ? 'colorShortWhite' : 'colorShortRandom'));
    const renju = !go && this.ai.rule === 'renju';
    this.ruleBtn.hidden = go;
    this.ruleBtn.title = t('ruleLabel');
    this.ruleBtn.textContent = t(renju ? 'ruleRenju' : 'ruleFree');
    const aside = this.aside();
    const ban = renju ? h('button', { type: 'button', class: 'aside small', 'data-action': 'ban-rules', on: { click: () => this.nav('/rules/gomoku') } }, t('banShort'), icon('arrow')) : null;
    this.more.replaceChildren(...(aside ? [aside] : []), ...(ban ? [ban] : []), ...(go && this.needDownload ? [h('p', { class: 'home-note', text: t('goFirstDownload') })] : []));
    this.pic.label('water', go ? 'capture' : 'match', t(go ? 'goPlayCapture' : 'homeMatch'), go ? t('goCaptureNote', { n: this.go.target }) : undefined);
    this.pic.label('friend', 'friend', t('homeFriend'));
    this.pic.label('local', 'local', t('playLocal'));
    this.pic.label('lab', 'lab', t('homeLab'));
    document.title = this.kind === 'gomoku' ? `${t('siteName')} · ${t('tagline')}` : `${this.kind === 'go' ? t('gameGo') : t('goPlayCapture')} · ${t('siteName')}`;
    this.layout();
    if (!zh) this.el.lang = 'en';
    else this.el.removeAttribute('lang');
  }

  /** 按屏幕把每样东西摆好。数都是样稿上的比例 */
  private layout(): void {
    const { W, H, wide, u } = this.pic.layout();
    const en = getLang() !== 'zh';
    // 和 home.css 里 .peak-home 是同一组数
    this.hill = hillAt(W, H);
    const set = (k: string, v: string) => this.pic.el.style.setProperty(k, v);
    const at = (e: HTMLElement, x: number, y: number) => Object.assign(e.style, { left: `${x.toFixed(1)}px`, top: `${y.toFixed(1)}px` });
    const fl = clamp((wide ? 19 : 16) * u, 14, 23);
    const big = (wide ? 70 : 42) * u;
    const kh = en ? 44 : Math.max(44, big * 1.14);
    set('--s', `${stoneAt(W, H)}px`);
    set('--fl', `${fl}px`);
    set('--fg', `${clamp((wide ? 50 : 33) * u, 27, 62) * (en && !wide ? 0.86 : 1)}px`);
    set('--fk', `${wide ? clamp(19 * u, 16, 24) : 16}px`);
    set('--d', `${wide ? clamp(17 * u, 12, 22) : 13}px`);
    set('--kh', `${kh}px`);
    this.levelBtns.forEach((_, i) => {
      const [x, y] = this.xy(i);
      at(this.dots[i], x, y);
      at(this.lanes[i], 4, y + (wide ? -4 * u : en ? -6 : 4));
      this.lanes[i].style.width = `${Math.max(0, x - (wide ? 20 * u : 8) - 4)}px`;
    });
    const p = this.levelBtns.map((_, v) => this.xy(v));
    const g = wide ? 46 * u : 34;
    const foot = this.hill.y + this.hill.h * (wide ? 0.8 : 0.86);
    const line = [...p.map(([x, y]) => [x + g, y + g]), [W, p[TOP][1] + g], [W, foot], [p[0][0] + g * 2, foot]];
    this.slope.style.clipPath = `polygon(${line.map(([x, y]) => `${x.toFixed(0)}px ${y.toFixed(0)}px`).join(', ')})`;
    // 英文标题长：往左让，不出右边
    const gx = Math.min(W * 0.74, en ? W - clamp(50 * u, 27, 62) * 6.8 - 12 : W, W - this.begin.offsetWidth - 14);
    // 横过来的手机矮：往上让一点，下面几行才放得下
    const tall = clamp(50 * u, 27, 62) * 1.25 + fl * 3.2 + 20 + ((this.kind === 'gomoku' ? this.ai.rule === 'renju' : this.needDownload) ? 25 : 0);
    // 竖屏：「和电脑下」是一笔墨，靠右压在山脚，拇指正好够到
    const inkW = Math.min(252 * u, W * 0.66);
    set('--bw', `${inkW.toFixed(1)}px`);
    at(this.begin, wide ? gx : W - inkW - 14 * u, wide ? Math.min(H * 0.785, H - tall - 12) : this.xy(0)[1] - 13 * u);
    set('--left', `${((W < 350 ? 10 : 24) - (W - inkW - 14 * u)).toFixed(1)}px`);
    const left = wide ? W * 0.045 : 24;
    const top = wide ? H * 0.06 : 20;
    at(this.brand, left, top);
    this.brand.style.fontSize = `${big}px`;
    if (en) at(this.games, left - 4, top + big * 1.3);
    else at(this.games, left + big * 1.14 + (wide ? 16 * u : 6), top + big * 1.14 - kh);
    this.put(this.v);
  }
}
