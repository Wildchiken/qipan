// 围棋首页（/go）：顶部切换棋种，大字标题，吃子围棋的一句话说明，四种玩法。

import { h } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { BoardView, miniBoard } from '../ui/board.ts';
import { tabBar } from '../ui/tabbar.ts';
import { gameSwitch, lastGameCard, segmented, store } from '../ui/home.ts';
import { getLang, setLang, t } from '../i18n.ts';
import { BLACK, WHITE } from '../game/rules.ts';
import { newRoomId } from '../modes/online-mode.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { GO_LEVELS } from './ai.ts';
import { GO_SIZES, GO_TARGETS, replayGo } from './rules.ts';
import { loadGoSettings, saveGoSettings, startNewGoGame, unfinishedGo, type GoSettings } from './go-mode.ts';
import { goLevelName } from './view.ts';

type Panel = 'ai' | 'friend' | 'local' | null;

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
  private open: Panel = 'ai';
  private st: GoSettings = loadGoSettings();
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

  private set(patch: Partial<GoSettings>): void {
    this.st = { ...this.st, ...patch };
    saveGoSettings(this.st);
    this.render();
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
        this.startBtn('start-go-ai', t('start'), () => {
          startNewGoGame('ai', this.st);
          this.nav('/go/ai');
        }),
      );
    }
    if (p === 'local') {
      return h(
        'div',
        { class: 'setup' },
        this.sizeTarget(),
        this.startBtn('start-go-local', t('start'), () => {
          startNewGoGame('local', this.st);
          this.nav('/go/local');
        }),
      );
    }
    if (p === 'friend') {
      return h(
        'div',
        { class: 'setup' },
        this.sizeTarget(),
        this.startBtn('create-go-room', t('createLink'), () => {
          const q = new URLSearchParams({ game: 'go', size: String(this.st.size), target: String(this.st.target), c: 'random' });
          this.nav(`/r/${newRoomId()}?${q.toString()}`);
        }),
      );
    }
    return null;
  }

  private row(id: Exclude<Panel, null>, no: string, title: string, sub: string): HTMLElement {
    const expanded = this.open === id;
    return h(
      'button',
      {
        type: 'button',
        class: expanded ? 'mode-row open' : 'mode-row',
        'data-mode': `go-${id}`,
        'aria-expanded': expanded ? 'true' : 'false',
        on: {
          click: () => {
            this.open = expanded ? null : id;
            this.render();
          },
        },
      },
      h('span', { class: 'mode-no', 'aria-hidden': 'true', text: no }),
      h('span', { class: 'mode-text' }, h('span', { class: 'mode-title', text: title }), h('span', { class: 'mode-sub', text: sub })),
      h('span', { class: 'chev', 'aria-hidden': 'true', text: expanded ? '−' : '→' }),
    );
  }

  private resumeCard(): HTMLElement | null {
    const ai = unfinishedGo('ai');
    const local = ai ? null : unfinishedGo('local');
    const u = ai ?? local;
    if (!u) return null;
    const text = `${t('goTitle')} · ${ai ? goLevelName(u.level) : t('playLocal')} · ${t('moveNo', { n: u.moves.length + 1 })}`;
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
      { type: 'button', class: 'resume', 'data-action': 'resume', on: { click: () => this.nav(ai ? '/go/ai' : '/go/local') } },
      h('span', { class: 'resume-art' }, miniBoard(u.moves, u.size, stones)),
      h('span', { class: 'resume-text' }, h('span', { class: 'resume-title', text: t('resume') }), sub),
      icon('arrow'),
    );
  }

  private render(): void {
    const zh = getLang() === 'zh';
    const no = zh ? ['一', '二', '三', '四'] : ['I', 'II', 'III', 'IV'];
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
      h(
        'section',
        { class: 'modes' },
        this.row('ai', no[0], t('playAI'), t('goPlayAISub')),
        this.open === 'ai' ? this.panel('ai') : null,
        this.row('friend', no[1], t('playFriend'), t('goFriendSub')),
        this.open === 'friend' ? this.panel('friend') : null,
        this.row('local', no[2], t('playLocal'), t('goLocalSub')),
        this.open === 'local' ? this.panel('local') : null,
        h(
          'div',
          { class: 'mode-row soon', 'aria-disabled': 'true' },
          h('span', { class: 'mode-no', 'aria-hidden': 'true', text: no[3] }),
          h('span', { class: 'mode-text' }, h('span', { class: 'mode-title', text: t('goFull') }), h('span', { class: 'mode-sub', text: t('goFullSub') })),
          h('span', { class: 'soon-tag', text: t('goSoon') }),
        ),
      ),
      h('footer', { class: 'foot' }, h('p', { text: t('goRulesNote') })),
      tabBar('play', this.nav),
    );
    document.title = `${t('gameGo')} · ${t('goTagline')}`;
  }
}
