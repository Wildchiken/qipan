// 围棋首页（/go）：先选下哪一种——吃子（入门）还是完整围棋，下面一句话写清怎么算赢；
// 再选和谁下。两种围棋的玩法列表一个样，不把"完整围棋"混在"和谁下"里面。

import { h } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { BoardView, miniBoard } from '../ui/board.ts';
import { tabBar } from '../ui/tabbar.ts';
import { modeArt } from '../ui/mode-art.ts';
import { gameSwitch, lastGameCard, segmented, store } from '../ui/home.ts';
import { ModeList } from '../ui/modes.ts';
import { getLang, setLang, t } from '../i18n.ts';
import { BLACK, WHITE } from '../game/rules.ts';
import { newRoomId } from '../modes/online-mode.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { GO_LEVELS } from './ai.ts';
import { FULL_SIZES, GO_SIZES, GO_TARGETS, replayGo } from './rules.ts';
import { FULL_LEVELS } from './katago/engine.ts';
import { loadGoSettings, saveGoSettings, startNewGoGame, unfinishedGo, type GoRule, type GoSettings } from './go-mode.ts';
import { fullLevelName, goLevelName } from './view.ts';

type Kind = 'ai' | 'friend' | 'local';
type Panel = Kind | null;

/** 按棋谱坐标（a1 在左下）摆子 */
function place(size: number, black: string, white: string): Uint8Array {
  const L = 'abcdefghjklmnopqrst';
  const b = new Uint8Array(size * size);
  const at = (s: string) => (size - parseInt(s.slice(1), 10)) * size + L.indexOf(s[0]);
  for (const s of black.split(' ').filter(Boolean)) b[at(s)] = BLACK;
  for (const s of white.split(' ').filter(Boolean)) b[at(s)] = WHITE;
  return b;
}

export class GoHome implements Screen {
  readonly el = h('main', { class: 'page home go-home' });
  private st: GoSettings = loadGoSettings();
  private open: Panel = null;
  private readonly art: BoardView;

  constructor(private readonly nav: Navigate) {
    store('qipan.lastGame', 'go');
    // 右上角斜放的一张 9 路小棋盘：白棋一块被黑棋围住
    this.art = new BoardView(9, { still: true });
    this.art.update({ stones: place(9, 'c3 d4 e4 f3 e6 f6 g5 d6', 'd5 e5 f5 f4 d3'), last: -1, turn: null });
    this.render();
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    // 无
  }

  private modes: ModeList | null = null;
  private readonly howEl = h('span');

  /** 记下新设置；不重画页面（分段选择自己会换选中） */
  private set(patch: Partial<GoSettings>): void {
    this.st = { ...this.st, ...patch };
    saveGoSettings(this.st);
    this.modes?.refreshSubs();
    this.howEl.textContent = this.how();
  }

  private how(): string {
    return this.full ? t('goHowFull') : t('goHowCapture', { n: this.st.target });
  }

  private get full(): boolean {
    return this.st.rule === 'full';
  }

  private go(kind: Kind): void {
    if (kind === 'friend') {
      const q = new URLSearchParams({ game: 'go', size: String(this.full ? this.st.fullSize : this.st.size), target: String(this.full ? 0 : this.st.target), c: 'random' });
      this.nav(`/r/${newRoomId()}?${q.toString()}`);
      return;
    }
    startNewGoGame(kind, this.st, this.full);
    this.nav(`/go/${this.full ? 'full/' : ''}${kind}`);
  }

  /** 副标题：现在的设置（点这一行就按它开始） */
  private summary(kind: Kind): string {
    const st = this.st;
    const size = t('goBoardN', { n: this.full ? st.fullSize : st.size });
    if (kind === 'ai') return `${this.full ? fullLevelName(st.fullLevel) : goLevelName(st.level)} · ${size}`;
    return `${kind === 'local' ? t('goLocalSub') : t('goFriendSub')} · ${size}`;
  }

  private sizeTarget(): HTMLElement {
    return h(
      'div',
      { class: 'field-row' },
      segmented(
        t('goBoardSize'),
        'sizes',
        GO_SIZES.map((n) => ({ value: n, text: t('goSizeName', { n }) })),
        this.st.size,
        (v) => this.set({ size: v }),
      ),
      segmented(
        t('goTarget'),
        'targets',
        GO_TARGETS.map((n) => ({ value: n, text: t('goTargetName', { n }) })),
        this.st.target,
        (v) => this.set({ target: v }),
      ),
    );
  }

  private startBtn(action: string, text: string, onClick: () => void): HTMLElement {
    return h('button', { type: 'button', class: 'btn seal-btn wide', 'data-action': action, text, on: { click: onClick } });
  }

  private fullSize(): HTMLElement {
    return segmented(
      t('goBoardSize'),
      'full-sizes',
      FULL_SIZES.map((n) => ({ value: n, text: t('goSizeName', { n }) })),
      this.st.fullSize,
      (v) => this.set({ fullSize: v }),
    );
  }

  private panel(p: Kind): HTMLElement {
    const full = this.full;
    const level = full
      ? segmented(
          t('level'),
          'full-levels',
          FULL_LEVELS.map((n) => ({ value: n, text: fullLevelName(n) })),
          this.st.fullLevel,
          (v) => this.set({ fullLevel: v }),
        )
      : segmented(
          t('level'),
          'levels',
          GO_LEVELS.map((n) => ({ value: n, text: goLevelName(n) })),
          this.st.level,
          (v) => this.set({ level: v }),
        );
    return h(
      'div',
      { class: 'setup' },
      p === 'ai' ? level : null,
      full ? this.fullSize() : this.sizeTarget(),
      full && p === 'ai' ? h('p', { class: 'setup-note', text: t('goFullDownload') }) : null,
      this.startBtn(p === 'friend' ? 'create-go-room' : `start-go-${full ? 'full-' : ''}${p}`, p === 'friend' ? t('createLink') : t('start'), () => this.go(p)),
    );
  }

  /** 先选下哪一种，一句话写清怎么算赢 */
  private rulePicker(): HTMLElement {
    const pick = segmented<GoRule>(
      t('goWhich'),
      'go-rule',
      [
        { value: 'capture', text: t('goRuleCapture') },
        { value: 'full', text: t('goRuleFull') },
      ],
      this.st.rule,
      (v) => {
        this.open = null;
        this.set({ rule: v });
        this.rebuildModes();
      },
    );
    return h(
      'section',
      { class: 'go-which' },
      pick,
      h('p', { class: 'go-how' }, this.howEl, ' ', h('button', { type: 'button', class: 'text-btn go-rules', text: t('goRulesLink'), on: { click: () => this.nav(this.full ? '/rules/go?full' : '/rules/go') } }), ' ', h('button', { type: 'button', class: 'text-btn go-rules', text: t('lessonsLink'), on: { click: () => this.nav('/learn/go/1') } })),
    );
  }

  private resumeCard(): HTMLElement | null {
    // 依次找：吃子人机、吃子同屏、完整围棋人机、完整围棋同屏
    const found = (
      [
        ['ai', false, '/go/ai'],
        ['local', false, '/go/local'],
        ['ai', true, '/go/full/ai'],
        ['local', true, '/go/full/local'],
      ] as const
    )
      .map(([kind, full, path]) => ({ kind, full, path, u: unfinishedGo(kind, full) }))
      .find((x) => x.u);
    if (!found?.u) return null;
    const { u, kind, full, path } = found;
    const who = kind === 'ai' ? (full ? fullLevelName(u.level) : goLevelName(u.level)) : t('playLocal');
    const text = `${full ? t('goFullTitle') : t('goTitle')} · ${who} · ${t('moveNo', { n: u.moves.length + 1 })}`;
    const sub = h('span', { class: 'resume-sub', text });
    if (u.yourTurn) sub.append(h('span', { class: 'red', text: ` · ${t('yourTurn')}` }));
    let stones: Uint8Array | undefined;
    try {
      stones = replayGo(u.moves, u.size).board;
    } catch {
      return null;
    }
    return h(
      'button',
      { type: 'button', class: 'resume', 'data-action': 'resume', on: { click: () => this.nav(path) } },
      h('span', { class: 'resume-art' }, miniBoard(u.moves, u.size, stones)),
      h('span', { class: 'resume-text' }, h('span', { class: 'resume-title', text: t('resume') }), sub),
      icon('arrow'),
    );
  }

  private makeModes(): ModeList {
    const no = getLang() === 'zh' ? ['一', '二', '三', '四'] : ['I', 'II', 'III', 'IV'];
    const kinds: Kind[] = ['ai', 'friend', 'local'];
    const title: Record<Kind, string> = { ai: t('playAI'), friend: t('playFriend'), local: t('playLocal') };
    return new ModeList(
      [
        ...kinds.map((id, n) => ({
          id,
          no: no[n],
          art: () => modeArt(id),
          title: title[id],
          sub: () => this.summary(id),
          mode: `go-${id}`,
          panel: () => this.panel(id),
          onGo: () => this.go(id),
        })),
        { id: 'lab', no: no[kinds.length], art: () => modeArt('lab'), title: t('lab'), sub: () => t(this.full ? 'labHome' : 'labHomeCapture'), mode: 'go-lab', onGo: () => this.nav('/go/analyze') },
      ],
      this.open,
      (o) => (this.open = o as Panel),
    );
  }

  /** 换了一种围棋：只换下面的列表 */
  private rebuildModes(): void {
    const old = this.modes!.el;
    this.modes = this.makeModes();
    old.replaceWith(this.modes.el);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) for (const e of [this.modes.el, this.howEl]) e.animate({ opacity: [0.2, 1] }, { duration: 180, easing: 'ease-out' });
  }

  private render(): void {
    const zh = getLang() === 'zh';
    this.howEl.textContent = this.how();
    this.modes = this.makeModes();
    this.el.replaceChildren(
      ...[
      h('div', { class: 'hero-art', 'aria-hidden': 'true' }, this.art.el),
      h(
        'header',
        { class: 'home-top' },
        h('span', { class: 'brand-seal', 'aria-hidden': 'true', text: t('brandSeal') }),
        gameSwitch('go', this.nav),
        h('button', { type: 'button', class: 'text-btn', text: t('language'), on: { click: () => setLang(zh ? 'en' : 'zh') } }),
      ),
      h('section', { class: 'hero' }, h('h1', { class: zh ? 'brush' : 'brush en', text: zh ? '围棋' : 'Go' }), h('p', { class: 'tagline', text: t('goTagline') })),
      this.resumeCard() ?? lastGameCard('go', this.nav),
      this.rulePicker(),
      this.modes.el,
      tabBar('play', this.nav),
      ].filter((e): e is HTMLElement => !!e),
    );
    document.title = `${t('gameGo')} · ${t('siteName')}`;
  }
}
