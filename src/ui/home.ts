// 首页：大字标题、继续上一盘、四种玩法。选"和电脑下""快速匹配""约朋友下"时就地展开选项，不跳页面。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { BoardView, miniBoard, stonesFromMoves } from './board.ts';
import { tabBar } from './tabbar.ts';
import { modeArt } from './mode-art.ts';
import { recordSeal, recordTitle } from './records.ts';
import { listRecords } from '../store/records.ts';
import { whenText } from '../modes/format.ts';
import { replayGo } from '../go/rules.ts';
import { getLang, levelName, setLang, t } from '../i18n.ts';
import { SIZE, colorOfMove, replay } from '../game/rules.ts';
import { loadAISettings, saveAISettings, startNewAIGame, type AISettings, type ColorChoice } from '../modes/ai-mode.ts';
import { startNewLocalGame } from '../modes/local-mode.ts';
import { ModeList } from './modes.ts';
import { newRoomId } from '../modes/online-mode.ts';
import { readJSON, type Navigate, type Screen } from '../modes/types.ts';
import { savedMatchTc, tcLabel } from './match.ts';
import type { MatchTc } from '../modes/matcher.ts';
import { TIME_CONTROLS } from '../shared/protocol.ts';
import type { Rule } from '../game/rules.ts';

type Panel = 'ai' | 'match' | 'friend' | null;

const FRIEND_COLOR_KEY = 'qipan.friend.color';
const FRIEND_CFG_KEY = 'qipan.friend.cfg';
const MATCH_TC_KEY = 'qipan.match.tc';

export function store(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, typeof v === 'string' ? v : JSON.stringify(v));
  } catch {
    // 无所谓
  }
}

interface Unfinished {
  path: string;
  moves: number[];
  text: string;
  yourTurn: boolean;
}

/** 本机有没有没下完的对局（电脑优先，其次同屏） */
function unfinished(): Unfinished | null {
  const ai = readJSON<{ moves: number[]; resigned: boolean; level: number; human: number }>('qipan.ai.game');
  try {
    if (ai?.moves?.length && !ai.resigned && !replay(ai.moves).result) {
      return {
        path: '/ai',
        moves: ai.moves,
        text: `${t('computerShort')} · ${levelName(ai.level)} · ${t('moveNo', { n: ai.moves.length + 1 })}`,
        yourTurn: colorOfMove(ai.moves.length) === ai.human,
      };
    }
  } catch {
    // 存档坏了就当没有
  }
  const local = readJSON<{ moves: number[] }>('qipan.local.game');
  try {
    if (local?.moves?.length && !replay(local.moves).result) {
      return { path: '/local', moves: local.moves, text: `${t('playLocal')} · ${t('moveNo', { n: local.moves.length + 1 })}`, yourTurn: false };
    }
  } catch {
    // 同上
  }
  return null;
}

/** 一组分段按钮（档位、颜色、时限） */
/**
 * 分段选择：点一下在原地换选中，黑块滑过去，不重画页面。
 * onPick 只管记下新值；要连带改别的地方（比如换规则要换一行设置）由调用方自己局部更新。
 */
export function segmented<T extends string | number>(
  label: string,
  name: string,
  options: { value: T; text: string }[],
  current: T,
  onPick: (v: T) => void,
): HTMLElement {
  const box = h('div', { class: `segmented ${name}` });
  const buttons = options.map((o) =>
    h('button', {
      type: 'button',
      class: o.value === current ? 'seg on' : 'seg',
      'aria-pressed': o.value === current ? 'true' : 'false',
      'data-value': String(o.value),
      text: o.text,
      on: {
        click: () => {
          if (!selectSeg(box, buttons[options.indexOf(o)])) return;
          onPick(o.value);
        },
      },
    }),
  );
  box.append(...buttons);
  return h('fieldset', { class: 'field' }, h('legend', { text: label }), box);
}

/** 分段选择里换选中（黑块滑过去）；点的就是已选中的返回 false */
export function selectSeg(box: HTMLElement, now: HTMLElement): boolean {
  const buttons = [...box.querySelectorAll<HTMLElement>('.seg')];
  const was = buttons.find((b) => b.classList.contains('on')) ?? null;
  if (was === now) return false;
  slideInk(box, was, now);
  for (const b of buttons) {
    const on = b === now;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  return true;
}

/** 选中的黑块从旧选项滑到新选项（滑的时候按钮自己的底色先不画） */
function slideInk(box: HTMLElement, from: HTMLElement | null, to: HTMLElement): void {
  if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches || !box.animate) return;
  // 连点：墨块还在滑，就从它此刻在屏幕上的位置接着滑向新的一格，不退回上一格再出发
  const old = box.querySelector<HTMLElement>('.seg-ink');
  const a = (old ?? from).getBoundingClientRect();
  old?.remove();
  const B = box.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const ink = h('span', { class: 'seg-ink', 'aria-hidden': 'true' });
  ink.style.left = `${b.left - B.left - box.clientLeft}px`;
  ink.style.width = `${b.width}px`;
  box.classList.add('sliding');
  box.prepend(ink);
  const anim = ink.animate(
    [{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }],
    { duration: 240, easing: 'cubic-bezier(.3,1.2,.45,1)' },
  );
  anim.onfinish = anim.oncancel = () => {
    if (!ink.isConnected) return;
    ink.remove();
    box.classList.remove('sliding');
  };
}

const LAST_GAME_KEY = 'qipan.lastGame';

/** 上次在首页选的棋种 */
export function lastGame(): 'gomoku' | 'go' {
  try {
    return localStorage.getItem(LAST_GAME_KEY) === 'go' ? 'go' : 'gomoku';
  } catch {
    return 'gomoku';
  }
}

/** 去某个棋种的首页，并记住这个选择 */
export function goHome(g: 'gomoku' | 'go', nav: Navigate): void {
  store(LAST_GAME_KEY, g);
  nav(g === 'go' ? '/go' : '/');
}

/** 首页顶部"五子棋 | 围棋"切换 */
export function gameSwitch(current: 'gomoku' | 'go', nav: Navigate): HTMLElement {
  const item = (g: 'gomoku' | 'go', text: string, path: string) =>
    h('button', {
      type: 'button',
      class: g === current ? 'game-tab on' : 'game-tab',
      'aria-current': g === current ? 'page' : false,
      'data-game': g,
      text,
      on: {
        click: () => {
          store(LAST_GAME_KEY, g);
          if (g !== current) nav(path);
        },
      },
    });
  return h('nav', { class: 'game-switch', 'aria-label': t('gameSwitch') }, item('gomoku', t('gameGomoku'), '/'), item('go', t('gameGo'), '/go'));
}

/** 最近一盘（某个棋种）：首页没有未完对局时显示 */
export function lastGameCard(game: 'gomoku' | 'go', nav: Navigate): HTMLElement | null {
  const r = listRecords().find((x) => (game === 'go') === (x.game === 'go'));
  if (!r) return null;
  const seal = recordSeal(r);
  const art =
    r.game === 'go' && r.go ? miniBoard(r.moves, r.go.size, replayGo(r.moves, r.go.size).board) : miniBoard(r.moves);
  const sub = [recordTitle(r), t('movesCount', { n: r.moves.length }), whenText(r.endedAt)].join(' · ');
  return h(
    'button',
    { type: 'button', class: 'resume last', 'data-action': 'last-game', on: { click: () => nav(`/records/${encodeURIComponent(r.id)}`) } },
    h('span', { class: 'resume-art' }, art),
    h('span', { class: 'resume-text' }, h('span', { class: 'resume-title', text: t('lastGame') }), h('span', { class: 'resume-sub', text: sub })),
    h('span', { class: seal.cls, 'aria-label': seal.text, text: seal.text }),
  );
}

/** 第一次来：一句话规则加一张小图 */
function introCard(nav: Navigate): HTMLElement {
  const b = new BoardView(7, { still: true });
  const stones = new Uint8Array(49);
  const row = [22, 23, 24, 25, 26];
  for (const i of row) stones[i] = 1;
  stones[21] = 2;
  stones[16] = 2;
  stones[30] = 2;
  b.update({ stones, last: -1, turn: null, winLine: row });
  return h(
    'div',
    { class: 'go-intro' },
    h('span', { class: 'go-intro-art', 'aria-hidden': 'true' }, b.el),
    h('span', { class: 'go-intro-text' }, h('b', { text: t('introTitle') }), h('span', null, t('introText'), ' ', h('button', { type: 'button', class: 'text-btn go-rules', text: t('lessonsLink'), on: { click: () => nav('/learn/gomoku/1') } }))),
  );
}

export class HomeScreen implements Screen {
  readonly el = h('main', { class: 'page home' });
  private open: Panel = null;
  private modes: ModeList | null = null;
  private ai: AISettings = loadAISettings();
  private friendColor: ColorChoice = (readJSON<ColorChoice>(FRIEND_COLOR_KEY) as ColorChoice) ?? 'random';
  private friendCfg: { tc: MatchTc; rule: Rule } = { tc: 'none', rule: 'free', ...readJSON<{ tc: MatchTc; rule: Rule }>(FRIEND_CFG_KEY) };
  private matchTc: MatchTc = savedMatchTc();
  private readonly art: BoardView;

  constructor(private readonly nav: Navigate) {
    // 右上角斜放的一张小棋盘：一段斜向四连加白棋的挡
    this.art = new BoardView(SIZE, { still: true });
    const L = 'abcdefghjklmnop';
    const at = (s: string) => (15 - parseInt(s.slice(1), 10)) * SIZE + L.indexOf(s[0]);
    // 手机上棋盘只露出右上角，摆一段斜向四连；电脑上整张棋盘都看得见，摆一盘中局
    const wide = window.matchMedia?.('(min-width: 768px)').matches;
    const pattern = wide
      ? ['h8', 'j9', 'j8', 'g8', 'k8', 'h9', 'l8', 'm8', 'j7', 'k6', 'h7', 'g6', 'h6', 'h5', 'j6']
      : ['m12', 'n11', 'l11', 'm10', 'k10', 'l12', 'j9'];
    const moves = pattern.map(at);
    this.art.update({ stones: stonesFromMoves(moves, moves.length, SIZE), last: -1, turn: null });
    this.render();
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    // 无
  }

  private colorOptions(randomFirst: boolean): { value: ColorChoice; text: string }[] {
    const opts: { value: ColorChoice; text: string }[] = [
      { value: 'black', text: t('blackFirst') },
      { value: 'white', text: t('white') },
    ];
    const random = { value: 'random' as ColorChoice, text: t('random') };
    return randomFirst ? [random, ...opts] : [...opts, random];
  }

  private tcOptions(untimedFirst: boolean): { value: MatchTc; text: string }[] {
    const list: MatchTc[] = untimedFirst ? ['none', ...TIME_CONTROLS] : [...TIME_CONTROLS, 'none'];
    return list.map((v) => ({ value: v, text: tcLabel(v) }));
  }

  private matchPanel(): HTMLElement {
    return h(
      'div',
      { class: 'setup' },
      segmented(t('timeControl'), 'tcs', this.tcOptions(false), this.matchTc, (v) => {
        this.matchTc = v;
        store(MATCH_TC_KEY, v);
        this.modes?.refreshSubs();
      }),
      h('p', { class: 'setup-note', text: t('renjuNote') }),
      h('button', {
        type: 'button',
        class: 'btn seal-btn wide',
        'data-action': 'start-match',
        text: t('startMatch'),
        on: { click: () => this.startMatch() },
      }),
    );
  }

  private aiPanel(): HTMLElement {
    return h(
      'div',
      { class: 'setup' },
      segmented(
        t('level'),
        'levels',
        [1, 2, 3, 4, 5].map((n) => ({ value: n, text: levelName(n) })),
        this.ai.level,
        (v) => this.setAI({ level: v }),
      ),
      segmented(t('yourColor'), 'colors', this.colorOptions(false), this.ai.color, (v) => this.setAI({ color: v })),
      h('button', {
        type: 'button',
        class: 'btn seal-btn wide',
        'data-action': 'start-ai',
        text: t('start'),
        on: { click: () => this.startAI() },
      }),
    );
  }

  private friendLink(): string {
    const cfg = this.friendCfg;
    const q = new URLSearchParams({ tc: cfg.tc, rule: cfg.rule });
    if (cfg.rule === 'free') q.set('c', this.friendColor);
    return `/r/${newRoomId()}?${q.toString()}`;
  }

  private setAI(patch: Partial<AISettings>): void {
    this.ai = { ...this.ai, ...patch };
    saveAISettings(this.ai);
    this.modes?.refreshSubs();
  }

  private startAI(): void {
    startNewAIGame(this.ai);
    this.nav('/ai');
  }

  private startMatch(): void {
    this.nav(`/match?tc=${encodeURIComponent(this.matchTc)}`);
  }

  private colorShort(c: ColorChoice): string {
    return t(c === 'black' ? 'colorShortBlack' : c === 'white' ? 'colorShortWhite' : 'colorShortRandom');
  }

  private friendPanel(): HTMLElement {
    const cfg = this.friendCfg;
    const setCfg = (patch: Partial<typeof cfg>) => {
      this.friendCfg = { ...this.friendCfg, ...patch };
      store(FRIEND_CFG_KEY, this.friendCfg);
    };
    return h(
      'div',
      { class: 'setup' },
      segmented<Rule>(
        t('ruleLabel'),
        'rules',
        [
          { value: 'free', text: t('ruleFree') },
          { value: 'renju', text: t('ruleRenju') },
        ],
        cfg.rule,
        (v) => {
          setCfg({ rule: v });
          this.modes?.refreshSubs();
          // 换规则：执黑执白那一行跟着换（禁手规则不能选颜色），只重做这一块
          this.modes?.refresh('friend');
        },
      ),
      segmented(t('timeControl'), 'tcs', this.tcOptions(true), cfg.tc, (v) => {
        setCfg({ tc: v });
        this.modes?.refreshSubs();
      }),
      cfg.rule === 'free'
        ? segmented(t('yourColor'), 'colors', this.colorOptions(true), this.friendColor, (v) => {
            this.friendColor = v;
            store(FRIEND_COLOR_KEY, v);
            this.modes?.refreshSubs();
          })
        : h('p', { class: 'setup-note', text: t('renjuNote') }),
      h('button', {
        type: 'button',
        class: 'btn seal-btn wide',
        'data-action': 'create-room',
        text: t('createLink'),
        on: { click: () => this.nav(this.friendLink()) },
      }),
    );
  }

  private resumeCard(): HTMLElement | null {
    const u = unfinished();
    if (!u) return null;
    const sub = h('span', { class: 'resume-sub', text: u.text });
    if (u.yourTurn) sub.append(h('span', { class: 'red', text: ` · ${t('yourTurn')}` }));
    return h(
      'button',
      { type: 'button', class: 'resume', 'data-action': 'resume', on: { click: () => this.nav(u.path) } },
      h('span', { class: 'resume-art' }, miniBoard(u.moves)),
      h('span', { class: 'resume-text' }, h('span', { class: 'resume-title', text: t('resume') }), sub),
      icon('arrow'),
    );
  }

  private render(): void {
    const zh = getLang() === 'zh';
    const no = zh ? ['一', '二', '三', '四', '五'] : ['I', 'II', 'III', 'IV', 'V'];
    this.modes = new ModeList(
      [
        // 副标题写现在的设置：点这一行就按它开始
        { id: 'ai', no: no[0], art: () => modeArt('ai', this.ai.color === 'white' ? 'w' : 'b'), title: t('playAI'), sub: () => `${levelName(this.ai.level)} · ${this.colorShort(this.ai.color)}`, panel: () => this.aiPanel(), onGo: () => this.startAI() },
        { id: 'match', no: no[1], art: () => modeArt('match'), title: t('quickMatch'), sub: () => t('matchSub', { tc: this.matchTc === 'none' ? tcLabel('none') : t('tcEach', { m: this.matchTc.split('+')[0] }) }), panel: () => this.matchPanel(), onGo: () => this.startMatch() },
        {
          id: 'friend',
          no: no[2],
          art: () => modeArt('friend', this.friendCfg.rule === 'free' && this.friendColor === 'white' ? 'w' : 'b'),
          title: t('playFriend'),
          sub: () => {
            const c = this.friendCfg;
            return [c.rule === 'free' ? t('ruleFree') : t('ruleRenju'), tcLabel(c.tc), c.rule === 'free' ? this.colorShort(this.friendColor) : ''].filter(Boolean).join(' · ');
          },
          panel: () => this.friendPanel(),
          onGo: () => this.nav(this.friendLink()),
        },
        {
          id: 'local',
          no: no[3],
          art: () => modeArt('local'),
          title: t('playLocal'),
          sub: () => t('playLocalSub'),
          onGo: () => {
            startNewLocalGame();
            this.nav('/local');
          },
        },
        { id: 'lab', no: no[4], art: () => modeArt('lab'), title: t('lab'), sub: () => t('labHome'), onGo: () => this.nav('/analyze') },
      ],
      this.open,
      (o) => (this.open = o as Panel),
    );
    this.el.replaceChildren(
      h('div', { class: 'hero-art', 'aria-hidden': 'true' }, this.art.el),
      h(
        'header',
        { class: 'home-top' },
        h('span', { class: 'brand-seal', 'aria-hidden': 'true', text: t('brandSeal') }),
        gameSwitch('gomoku', this.nav),
        h('button', {
          type: 'button',
          class: 'text-btn',
          text: t('language'),
          on: { click: () => setLang(zh ? 'en' : 'zh') },
        }),
      ),
      h('section', { class: 'hero' }, h('h1', { class: zh ? 'brush' : 'brush en', text: t('appName') }), h('p', { class: 'tagline', text: t('taglineShort') })),
      this.resumeCard() ?? lastGameCard('gomoku', this.nav) ?? introCard(this.nav),
      this.modes.el,
      tabBar('play', this.nav),
    );
    document.title = `${t('siteName')} · ${t('tagline')}`;
  }
}
