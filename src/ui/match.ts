// 快速匹配等待页 /match?tc=5+5：连上大厅排队，配上了就进房间。

import { t } from '../i18n.ts';
import { PING, PROVISIONAL_GAMES, START_RATING, TIME_CONTROLS, isTimeControl, type LobbyServerMsg, type TimeControl } from '../shared/protocol.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';
import { tabBar } from './tabbar.ts';
import { ensureNickname } from './name-sheet.ts';
import { NAME_MAX, settings, updateSettings } from '../store/settings.ts';
import { cleanName } from '../shared/protocol.ts';
import { loadRating, playerId, saveRating } from '../store/player.ts';

const TC_KEY = 'qipan.match.tc';

/** 'none' 表示不计时 */
export type MatchTc = TimeControl | 'none';

export function savedMatchTc(): MatchTc {
  try {
    const v = localStorage.getItem(TC_KEY);
    if (v === 'none' || isTimeControl(v)) return v;
  } catch {
    // 读不到就用默认
  }
  return '5+5';
}

export function parseMatchTc(v: string | null): MatchTc {
  return v === 'none' || isTimeControl(v) ? v : savedMatchTc();
}

export const tcLabel = (tc: MatchTc): string => (tc === 'none' ? t('untimed') : tc);

export class MatchScreen implements Screen {
  readonly el = h('main', { class: 'page match' });
  private ws: WebSocket | null = null;
  private since = Date.now();
  private rating = loadRating();
  private waiting: number | null = null;
  private error = '';
  private retry = 0;
  private retryTimer = 0;
  private pingTimer = 0;
  private clockTimer = 0;
  private disposed = false;
  private readonly elapsedEl = h('p', { class: 'match-time', role: 'timer' });
  private editingName = false;

  constructor(
    private readonly nav: Navigate,
    private tc: MatchTc,
  ) {
    this.render();
    ensureNickname();
    this.connect();
    this.clockTimer = window.setInterval(() => this.paintElapsed(), 500);
  }

  private connect(): void {
    if (this.disposed) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/api/lobby/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.error = '';
      ws.send(JSON.stringify({ t: 'seek', pid: playerId(), tc: this.tc === 'none' ? null : this.tc, name: settings().nickname ?? undefined }));
      clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(PING);
      }, 25_000);
      this.render();
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      let msg: LobbyServerMsg;
      try {
        msg = JSON.parse(e.data) as LobbyServerMsg;
      } catch {
        return;
      }
      if (msg.t === 'seeking') {
        this.rating = { r: msg.r, n: msg.n };
        saveRating(this.rating);
        this.waiting = msg.waiting;
        this.render();
      } else if (msg.t === 'matched') {
        this.disposed = true;
        this.ws = null;
        ws.close();
        this.nav(`/r/${msg.room}?m=1`);
      } else if (msg.t === 'error' && msg.code === 'replaced') {
        this.error = t('replaced');
        this.disposed = true;
        this.render();
      }
    };
    ws.onclose = () => {
      clearInterval(this.pingTimer);
      if (this.disposed || this.ws !== ws) return;
      this.error = t('lobbyError');
      this.render();
      this.retryTimer = window.setTimeout(() => this.connect(), Math.min(8000, 500 * 2 ** this.retry++));
    };
  }

  /** 等待页上那一行：对手看到的名字 · 改。点"改"原地变成输入框，不挡任何按钮 */
  private nameLine(): HTMLElement {
    const name = settings().nickname ?? '';
    if (!this.editingName) {
      return h(
        'p',
        { class: 'match-name' },
        h('span', { text: t('opponentSees', { name }) }),
        h('button', {
          type: 'button',
          class: 'text-btn',
          'data-action': 'rename',
          text: t('renameShort'),
          on: {
            click: () => {
              this.editingName = true;
              this.render();
              const input = this.el.querySelector<HTMLInputElement>('.match-name input');
              input?.focus();
              input?.select();
            },
          },
        }),
      );
    }
    const input = h('input', {
      class: 'name-input',
      type: 'text',
      maxlength: NAME_MAX * 2,
      value: name,
      'aria-label': t('nickname'),
      autocomplete: 'nickname',
      enterkeyhint: 'done',
    }) as HTMLInputElement;
    const save = () => {
      if (!this.editingName) return;
      this.editingName = false;
      const v = cleanName(input.value);
      if (v && v !== name) {
        updateSettings({ nickname: v });
        this.requeue();
      }
      this.render();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') save();
      if (e.key === 'Escape') {
        this.editingName = false;
        this.render();
      }
    });
    return h(
      'form',
      { class: 'match-name editing', on: { submit: (e: Event) => (e.preventDefault(), save()) } },
      input,
      h('button', { type: 'submit', class: 'btn seal-btn', text: t('save') }),
    );
  }

  /** 名字改了：用新名字重新排队，已等的时间照算 */
  private requeue(): void {
    const old = this.ws;
    this.ws = null;
    old?.close();
    clearTimeout(this.retryTimer);
    this.disposed = false;
    this.connect();
  }

  /** 换时限：重新排队 */
  private pick(tc: MatchTc): void {
    if (tc === this.tc) return;
    this.tc = tc;
    try {
      localStorage.setItem(TC_KEY, tc);
    } catch {
      // 无所谓
    }
    history.replaceState(history.state, '', `/match?tc=${encodeURIComponent(tc)}`);
    this.since = Date.now();
    this.waiting = null;
    const old = this.ws;
    this.ws = null;
    old?.close();
    clearTimeout(this.retryTimer);
    this.disposed = false;
    this.connect();
    this.render();
  }

  private paintElapsed(): void {
    const s = Math.floor((Date.now() - this.since) / 1000);
    this.elapsedEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const r = this.rating ?? { r: START_RATING, n: 0 };
    const ratingLine = `${t('yourRating', { r: r.r })}${r.n < PROVISIONAL_GAMES ? ` · ${t('provisional', { n: PROVISIONAL_GAMES })}` : ''}`;
    const opts: MatchTc[] = [...TIME_CONTROLS, 'none'];
    this.paintElapsed();
    this.el.replaceChildren(
      h(
        'header',
        { class: 'bar' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('back'), on: { click: () => this.nav('/') } }, icon('back')),
        h('div', { class: 'bar-mid' }, h('h1', { class: 'title', text: t('quickMatch') })),
        h('span', { class: 'icon-btn', 'aria-hidden': 'true' }),
      ),
      h(
        'section',
        { class: 'match-tc' },
        h('p', { class: 'sec-title', text: t('timeControl') }),
        h(
          'div',
          { class: 'segmented tcs' },
          ...opts.map((tc) =>
            h('button', {
              type: 'button',
              class: tc === this.tc ? 'seg on' : 'seg',
              'aria-pressed': tc === this.tc ? 'true' : 'false',
              'data-tc': tc,
              text: tcLabel(tc),
              on: { click: () => this.pick(tc) },
            }),
          ),
        ),
        h('p', { class: 'muted', text: t('renjuNote') }),
      ),
      h(
        'section',
        { class: 'match-radar', 'aria-hidden': 'true' },
        h('span', { class: 'ripple' }),
        h('span', { class: 'ripple' }),
        h('span', { class: 'ripple' }),
        h('span', { class: 'radar-stone b' }),
        h('span', { class: 'radar-stone w' }),
      ),
      h(
        'section',
        { class: 'match-status', role: 'status' },
        h('p', { class: 'match-title', text: this.error || t('seeking') }),
        this.elapsedEl,
        h('p', { class: 'muted', text: ratingLine }),
        this.nameLine(),
        this.waiting !== null ? h('p', { class: 'muted', text: this.waiting > 0 ? t('seekWaiting', { n: this.waiting }) : t('seekAlone') }) : null,
      ),
      h(
        'div',
        { class: 'match-foot' },
        h('button', { type: 'button', class: 'btn line-btn wide', 'data-action': 'cancel-match', text: t('cancel'), on: { click: () => this.nav('/') } }),
        h('p', { class: 'muted', text: t('ratingDevice') }),
      ),
      tabBar('play', this.nav),
    );
    document.title = `${t('quickMatch')} · ${t('siteName')}`;
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    clearInterval(this.clockTimer);
    this.ws?.close();
    this.ws = null;
  }
}
