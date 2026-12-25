// 快速匹配等待页 /match?tc=5+5：你的船停在江上，等对面那只（和首页是同一幅画，src/ui/picture.ts）。旁边选时限、看排队情况。
// 排队本身在 modes/matcher.ts，配上了由 main.ts 带进房间。

import { t } from '../i18n.ts';
import { PROVISIONAL_GAMES, START_RATING, TIME_CONTROLS, isTimeControl } from '../shared/protocol.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { h } from './dom.ts';
import { icon } from './icons.ts';
import { ensureNickname } from './name-sheet.ts';
import { NAME_MAX, settings, updateSettings } from '../store/settings.ts';
import { cleanName } from '../shared/protocol.ts';
import { Picture, pictureOf } from './picture.ts';
import { matcher, type MatchTc } from '../modes/matcher.ts';
import { keepOrNewAIGame } from '../modes/ai-mode.ts';

const TC_KEY = 'qipan.match.tc';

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
  readonly back = '/';
  private readonly pic = new Picture('match');
  private readonly body = h('div', { class: 'by-pic' });
  readonly el = h('main', { class: 'page match' }, this.pic.el, this.body);
  /** 配上了：对面的船正划过来，马上进对局 */
  private came = false;
  private readonly unsub: () => void;
  private readonly clockTimer: number;
  private readonly elapsedEl = h('p', { class: 'match-time', role: 'timer' });
  private editingName = false;

  constructor(
    private readonly nav: Navigate,
    private tc: MatchTc,
  ) {
    ensureNickname();
    pictureOf.set(this.el, this.pic);
    this.pic.come('match', true, true);
    addEventListener('resize', this.onResize);
    matcher.start(this.tc);
    this.render();
    this.unsub = matcher.subscribe(() => {
      // 正在改名字时不重画，免得输入框被换掉
      if (!this.editingName) this.render();
    });
    this.clockTimer = window.setInterval(() => this.paintElapsed(), 500);
  }

  private readonly onResize = (): void => void this.pic.layout();

  arrived(): void {
    this.came = true;
    this.editingName = false;
    this.pic.met();
    this.render();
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
          on: {
            click: () => {
              this.editingName = true;
              this.render();
              const input = this.body.querySelector<HTMLInputElement>('.match-name input');
              input?.focus();
              input?.select();
            },
          },
        }, icon('edit'), t('renameShort')),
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
        matcher.requeue();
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
    matcher.start(tc);
  }

  /** 边下边等：排队不断，配上了自动进对局 */
  private playMeanwhile(): void {
    keepOrNewAIGame();
    this.nav('/ai');
  }

  /** 有没有人在等：同一时限、别的时限（点一下就过去） */
  private crowd(): HTMLElement | null {
    if (matcher.waiting === null) return null;
    if (matcher.waiting > 0) return h('p', { class: 'muted', text: t('seekWaiting', { n: matcher.waiting }) });
    const o = [...matcher.others].sort((a, b) => b.n - a.n)[0];
    if (!o) return h('p', { class: 'muted', text: t('seekAlone') });
    return h(
      'p',
      { class: 'match-name' },
      h('span', { text: t('seekOther', { tc: tcLabel(o.tc), n: o.n }) }),
      h('button', { type: 'button', class: 'text-btn', 'data-action': 'switch-tc', on: { click: () => this.pick(o.tc) } }, t('seekSwitch'), icon('arrow')),
    );
  }

  private paintElapsed(): void {
    const s = Math.floor((Date.now() - (matcher.since || Date.now())) / 1000);
    this.elapsedEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const back = h('button', { class: 'icon-btn away', type: 'button', 'aria-label': t('back'), on: { click: () => this.nav('/') } }, icon('back'));
    this.el.querySelector(':scope > .away')?.remove();
    document.title = `${t('quickMatch')} · ${t('siteName')}`;
    if (this.came) return this.body.replaceChildren(h('section', { class: 'match-status', role: 'status' }, h('p', { class: 'match-title', text: t('matchCame') })));
    this.el.append(back);
    const r = matcher.rating ?? { r: START_RATING, n: 0 };
    const ratingLine = `${t('yourRating', { r: r.r })}${r.n < PROVISIONAL_GAMES ? ` · ${t('provisional', { n: PROVISIONAL_GAMES })}` : ''}`;
    const opts: MatchTc[] = [...TIME_CONTROLS, 'none'];
    this.paintElapsed();
    this.body.replaceChildren(
      h(
        'section',
        { class: 'match-status', role: 'status' },
        h('p', { class: 'match-title', text: matcher.error === 'replaced' ? t('replaced') : matcher.error ? t('lobbyError') : t('seeking') }),
        this.elapsedEl,
        this.crowd(),
        this.nameLine(),
        h('p', { class: 'muted', text: ratingLine }),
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
      ),
      h(
        'div',
        { class: 'match-foot' },
        matcher.active
          ? h('button', { type: 'button', class: 'btn seal-btn wide', 'data-action': 'play-meanwhile', text: t('playMeanwhile'), on: { click: () => this.playMeanwhile() } })
          : h('button', { type: 'button', class: 'btn seal-btn wide', 'data-action': 'search-again', text: t('startMatch'), on: { click: () => matcher.start(this.tc) } }),
        h('button', { type: 'button', class: 'btn line-btn wide', 'data-action': 'cancel-match', text: t('cancel'), on: { click: () => this.nav('/') } }),
        h('p', { class: 'muted' }, `${t(matcher.active ? 'playMeanwhileSub' : 'ratingDevice')} `, h('button', { type: 'button', class: 'text-btn go-rules', on: { click: () => this.nav('/rules/gomoku') } }, t('goRulesLink'), icon('arrow'))),
      ),
    );
  }

  dispose(): void {
    this.unsub();
    clearInterval(this.clockTimer);
    removeEventListener('resize', this.onResize);
  }
}
