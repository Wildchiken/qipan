// 围棋首页（/go）：顶部切换棋种，大字标题，吃子围棋的一句话说明，四种玩法。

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
import { loadGoSettings, saveGoSettings, startNewGoGame, unfinishedGo, type GoSettings } from './go-mode.ts';
import { fullLevelName, goLevelName } from './view.ts';

type Panel = 'ai' | 'friend' | 'local' | 'full' | null;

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
  /** 完整围棋的对手：电脑还是同屏 */
  private fullVs: 'ai' | 'local' = 'ai';
  private readonly art: BoardView;
  private readonly intro: BoardView;

  constructor(private readonly nav: Navigate) {
    store('qipan.lastGame', 'go');
    // 右上角斜放的一张 9 路小棋盘：白棋一块被黑棋围住
    this.art = new BoardView(9, { still: true });
    this.art.update({ stones: place(9, 'c3 d4 e4 f3 e6 f6 g5 d6', 'd5 e5 f5 f4 d3'), last: -1, turn: null });
    // 说明卡上的 5 路小图：白子只剩一口气
    this.intro = new BoardView(5, { still: true });
    this.intro.update({ stones: place(5, 'b3 c4 d3', 'c3'), last: -1, turn: null, atari: [12], libs: [17] });
    this.render();
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    // 无
  }

  private modes: ModeList | null = null;

  /** 记下新设置；不重画页面（分段选择自己会换选中） */
  private set(patch: Partial<GoSettings>): void {
    this.st = { ...this.st, ...patch };
    saveGoSettings(this.st);
    this.modes?.refreshSubs();
  }

  private go(kind: 'ai' | 'local' | 'friend' | 'full'): void {
    if (kind === 'ai') {
      startNewGoGame('ai', this.st, false);
      this.nav('/go/ai');
    } else if (kind === 'local') {
      startNewGoGame('local', this.st, false);
      this.nav('/go/local');
    } else if (kind === 'full') {
      startNewGoGame(this.fullVs, this.st, true);
      this.nav(this.fullVs === 'ai' ? '/go/full/ai' : '/go/full/local');
    } else {
      const q = new URLSearchParams({ game: 'go', size: String(this.st.size), target: String(this.st.target), c: 'random' });
      this.nav(`/r/${newRoomId()}?${q.toString()}`);
    }
  }

  /** 副标题：现在的设置（点这一行就按它开始） */
  private summary(kind: 'ai' | 'local' | 'friend' | 'full'): string {
    const st = this.st;
    const base = `${t('goSizeName', { n: st.size })} · ${t('goWinBy', { n: st.target })}`;
    if (kind === 'ai') return `${base} · ${goLevelName(st.level)}`;
    if (kind === 'full') {
      const who = this.fullVs === 'ai' ? `${t('computerShort')} ${fullLevelName(st.fullLevel)}` : t('playLocal');
      return `${who} · ${t('goSizeName', { n: st.fullSize })}`;
    }
    return base;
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

  private panel(p: Panel): HTMLElement | null {
    if (p === 'ai') {
      return h(
        'div',
        { class: 'setup' },
        this.sizeTarget(),
        segmented(
          t('level'),
          'levels',
          GO_LEVELS.map((n) => ({ value: n, text: goLevelName(n) })),
          this.st.level,
          (v) => this.set({ level: v }),
        ),
        this.startBtn('start-go-ai', t('start'), () => this.go('ai')),
      );
    }
    if (p === 'local') {
      return h(
        'div',
        { class: 'setup' },
        this.sizeTarget(),
        this.startBtn('start-go-local', t('start'), () => this.go('local')),
      );
    }
    if (p === 'full') {
      const ai = this.fullVs === 'ai';
      return h(
        'div',
        { class: 'setup' },
        h(
          'div',
          { class: 'field-row' },
          segmented(
            t('goOpponent'),
            'full-vs',
            [
              { value: 'ai' as const, text: t('computerShort') },
              { value: 'local' as const, text: t('playLocal') },
            ],
            this.fullVs,
            (v) => {
              this.fullVs = v;
              // 换成同屏就不用选难度：只重做这一块
              this.modes?.refresh('full');
              this.modes?.refreshSubs();
            },
          ),
          segmented(
            t('goBoardSize'),
            'full-sizes',
            FULL_SIZES.map((n) => ({ value: n, text: t('goSizeName', { n }) })),
            this.st.fullSize,
            (v) => this.set({ fullSize: v }),
          ),
        ),
        ai
          ? segmented(
              t('level'),
              'full-levels',
              FULL_LEVELS.map((n) => ({ value: n, text: fullLevelName(n) })),
              this.st.fullLevel,
              (v) => this.set({ fullLevel: v }),
            )
          : null,
        h('p', { class: 'setup-note', text: t('goFullRulesNote') + (ai ? ' ' + t('goFullDownload') : '') }),
        this.startBtn(ai ? 'start-go-full-ai' : 'start-go-full-local', t('start'), () => this.go('full')),
      );
    }
    if (p === 'friend') {
      return h(
        'div',
        { class: 'setup' },
        this.sizeTarget(),
        this.startBtn('create-go-room', t('createLink'), () => this.go('friend')),
      );
    }
    return null;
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

  private render(): void {
    const zh = getLang() === 'zh';
    const no = zh ? ['一', '二', '三', '四'] : ['I', 'II', 'III', 'IV'];
    const item = (id: Exclude<Panel, null>, n: number, title: string) => ({
      id,
      no: no[n],
      art: () => modeArt(id === 'full' ? 'full' : id),
      title,
      sub: () => this.summary(id),
      mode: `go-${id}`,
      panel: () => this.panel(id)!,
      onGo: () => this.go(id),
    });
    this.modes = new ModeList(
      [
        item('ai', 0, t('playAI')),
        item('friend', 1, t('playFriend')),
        item('local', 2, t('playLocal')),
        item('full', 3, t('goFull')),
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
        gameSwitch('go', this.nav),
        h('button', { type: 'button', class: 'text-btn', text: t('language'), on: { click: () => setLang(zh ? 'en' : 'zh') } }),
      ),
      h('section', { class: 'hero' }, h('h1', { class: zh ? 'brush' : 'brush en', text: zh ? '围棋' : 'Go' }), h('p', { class: 'tagline', text: t('goTagline') })),
      this.resumeCard() ??
        lastGameCard('go', this.nav) ??
        h(
          'div',
          { class: 'go-intro' },
          h('span', { class: 'go-intro-art', 'aria-hidden': 'true' }, this.intro.el),
          h('span', { class: 'go-intro-text' }, h('b', { text: t('goIntroTitle') }), h('span', { text: t('goIntro') })),
        ),
      this.modes.el,
      h('footer', { class: 'foot' }, h('p', { text: t('goRulesNote') })),
      tabBar('play', this.nav),
    );
    document.title = `${t('gameGo')} · ${t('siteName')}`;
  }
}
