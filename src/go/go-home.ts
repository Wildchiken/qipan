// 围棋首页（/go）。围棋只有一种：先选几路棋盘，再选和谁下。
// 吃子是入门第一课：没下过围棋的人在最上面看到它；下过以后收成底部一行，点进去是它自己的小页（/go/capture）。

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
import { goBack, type Navigate, type Screen } from '../modes/types.ts';
import { GO_LEVELS } from './ai.ts';
import { listRecords } from '../store/records.ts';
import { DEFAULT_GO, FULL_SIZES, GO_SIZES, GO_TARGETS, replayGo } from './rules.ts';
import { FULL_LEVELS } from './katago/engine.ts';
import { loadGoSettings, saveGoSettings, startNewGoGame, unfinishedGo, type GoSettings } from './go-mode.ts';
import { fullLevelName, goGameTitle, goLevelName } from './view.ts';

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

  /** 下过正式的围棋：不再当新手 */
  private readonly played = this.st.played || listRecords().some((r) => r.go?.target === 0);
  /** 围棋电脑还没下载过：第一次点之前先说清要下多少 */
  private needDownload = true;

  /** full 为假：吃子的小页 */
  constructor(
    private readonly nav: Navigate,
    private readonly full = true,
  ) {
    store('qipan.lastGame', 'go');
    // 右上角斜放的一张 9 路小棋盘：白棋一块被黑棋围住
    this.art = new BoardView(9, { still: true });
    this.art.update({ stones: place(9, 'c3 d4 e4 f3 e6 f6 g5 d6', 'd5 e5 f5 f4 d3'), last: -1, turn: null });
    this.render();
    if (full && 'caches' in window) {
      caches.has('qipan-engine').then(
        (has) => {
          this.needDownload = !has;
          this.modes?.refreshSubs();
        },
        () => undefined,
      );
    }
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
    this.howEl.textContent = t('goHowCapture', { n: this.st.target });
  }

  private go(kind: Kind): void {
    if (kind === 'friend') {
      if (this.full) this.set({ played: true });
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
    if (this.full) {
      if (kind === 'ai') return `${fullLevelName(st.fullLevel)} · ${this.needDownload ? t('goFirstDownload') : t('colorShortBlack')}`;
      return kind === 'local' ? t('goLocalSub') : t('goFriendSub');
    }
    return `${kind === 'ai' ? goLevelName(st.level) : kind === 'local' ? t('goLocalSub') : t('goFriendSub')} · ${t('goBoardN', { n: st.size })}`;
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
      full ? null : this.sizeTarget(),
      full && this.needDownload ? h('p', { class: 'setup-note', text: t('goFullDownload') }) : null,
      this.startBtn(p === 'friend' ? 'create-go-room' : `start-go-${full ? 'full-' : ''}${p}`, p === 'friend' ? t('createLink') : t('start'), () => this.go(p)),
    );
  }

  /** 几路棋盘：选一次，和谁下都用它 */
  private sizePicker(): HTMLElement {
    return h(
      'section',
      { class: 'go-which' },
      segmented(
        t('goBoardSize'),
        'full-sizes',
        FULL_SIZES.map((n) => ({ value: n, text: t('goSizeName', { n }) })),
        this.st.fullSize,
        (v) => this.set({ fullSize: v }),
      ),
    );
  }

  private link(text: string, path: string): HTMLElement {
    return h('button', { type: 'button', class: 'text-btn go-rules', text, on: { click: () => this.nav(path) } });
  }

  /** 没下过围棋的人：先玩一盘吃子；玩过吃子的，下一步是 9 路围棋 */
  private firstCard(): HTMLElement {
    const knows = listRecords().some((r) => r.go?.target);
    const b = new BoardView(5, { still: true });
    b.update({ stones: place(5, 'b3 c4 d3', 'c3'), last: -1, turn: null, atari: [12], libs: [17] });
    return h(
      'section',
      { class: 'go-intro go-first' },
      h('span', { class: 'go-intro-art', 'aria-hidden': 'true' }, b.el),
      h(
        'div',
        { class: 'go-intro-text' },
        h('b', { text: t(knows ? 'goNext' : 'goFirst') }),
        h('span', { text: t(knows ? 'goNextSub' : 'goFirstSub') }),
        h(
          'div',
          { class: 'go-first-row' },
          h('button', { type: 'button', class: 'btn seal-btn', 'data-action': knows ? 'first-go' : 'first-capture', text: t(knows ? 'goNextPlay' : 'goFirstPlay'), on: { click: () => this.playFirst(knows) } }),
          // 会提子的人直接从围地学起
          knows ? this.link(t('goAreaLessons'), '/learn/go/6') : this.link(t('goLessonsLink'), '/learn/go/1'),
        ),
      ),
    );
  }

  /** 新手的第一盘：9 路、最容易的电脑；吃子是先吃 5 子 */
  private playFirst(full: boolean): void {
    startNewGoGame('ai', { ...this.st, ...DEFAULT_GO, level: 1, fullSize: 9, fullLevel: 1 }, full);
    this.nav(full ? '/go/full/ai' : '/go/ai');
  }

  /** 吃子小页：一句话写清怎么算赢 */
  private captureHow(): HTMLElement {
    this.howEl.textContent = t('goHowCapture', { n: this.st.target });
    return h('section', { class: 'go-which' }, h('p', { class: 'go-how' }, this.howEl, ' ', this.link(t('goRulesLink'), '/rules/go'), ' ', this.link(t('goLessonsLink'), '/learn/go/1')));
  }

  /** 列表下面一行：吃子的入口和规则 */
  private foot(): HTMLElement {
    return h('p', { class: 'go-foot' }, h('span', null, t(this.played ? 'goTeach' : 'goWithFriend'), ' ', this.link(t('goPlayCapture'), '/go/capture')), this.link(t('goRulesLink'), '/rules/go?full'));
  }

  private resumeCard(): HTMLElement | null {
    // 依次找：围棋人机、同屏，吃子人机、同屏
    const found = (
      [
        ['ai', true, '/go/full/ai'],
        ['local', true, '/go/full/local'],
        ['ai', false, '/go/ai'],
        ['local', false, '/go/local'],
      ] as const
    )
      .map(([kind, full, path]) => ({ kind, full, path, u: unfinishedGo(kind, full) }))
      .find((x) => x.u);
    if (!found?.u) return null;
    const { u, kind, full, path } = found;
    const who = kind === 'ai' ? (full ? fullLevelName(u.level) : goLevelName(u.level)) : t('playLocal');
    const text = `${goGameTitle(u.size, full ? 0 : 1)} · ${who} · ${t('moveNo', { n: u.moves.length + 1 })}`;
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
          // 正式围棋的棋盘大小在上面选，约朋友和同屏就没有别的可调
          panel: this.full && id !== 'ai' ? undefined : () => this.panel(id),
          onGo: () => this.go(id),
        })),
        ...(this.full ? [{ id: 'lab', no: no[kinds.length], art: () => modeArt('lab'), title: t('lab'), sub: () => t('labHome'), mode: 'go-lab', onGo: () => this.nav('/go/analyze') }] : []),
      ],
      this.open,
      (o) => (this.open = o as Panel),
    );
  }

  private render(): void {
    const zh = getLang() === 'zh';
    const full = this.full;
    this.modes = this.makeModes();
    const name = full ? t('gameGo') : t('goTitle');
    const parts: (HTMLElement | null)[] = [
      h('div', { class: 'hero-art', 'aria-hidden': 'true' }, this.art.el),
      h(
        'header',
        { class: 'home-top' },
        full
          ? h('span', { class: 'brand-seal', 'aria-hidden': 'true', text: t('brandSeal') })
          : h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => goBack(this.nav, '/go') } }, icon('back')),
        full ? gameSwitch('go', this.nav) : null,
        h('button', { type: 'button', class: 'text-btn', text: t('language'), on: { click: () => setLang(zh ? 'en' : 'zh') } }),
      ),
      h('section', { class: 'hero' }, h('h1', { class: zh ? 'brush' : 'brush en', text: name }), h('p', { class: 'tagline', text: t(full ? 'goTagline' : 'goCaptureTagline') })),
      full ? (this.resumeCard() ?? (this.played ? lastGameCard('go', this.nav) : this.firstCard())) : null,
      full ? this.sizePicker() : this.captureHow(),
      this.modes.el,
      full ? this.foot() : null,
      tabBar('play', this.nav),
    ];
    this.el.replaceChildren(...parts.filter((e): e is HTMLElement => !!e));
    document.title = `${name} · ${t('siteName')}`;
  }
}
