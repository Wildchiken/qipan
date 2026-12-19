// "我的"：昵称和本机设置。不注册，全部存在这台设备上。

import { h } from './dom.ts';
import { selectSeg } from './home.ts';
import { tabBar } from './tabbar.ts';
import { getLang, setLang, t, type Lang } from '../i18n.ts';
import { cleanName } from '../shared/protocol.ts';
import { NAME_MAX, settings, updateSettings, type BoardStyle, type Settings } from '../store/settings.ts';
import { listRecords, outcome } from '../store/records.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { fetchRating, loadRating, type LocalRating } from '../store/player.ts';
import { PROVISIONAL_GAMES, START_RATING } from '../shared/protocol.ts';

export class MeScreen implements Screen {
  readonly el = h('main', { class: 'page me' });
  private editing = false;
  private rating: LocalRating | null = loadRating();
  private disposed = false;

  constructor(private readonly nav: Navigate) {
    this.render();
    // 以服务器为准刷新一次（离线就用本机副本）
    void fetchRating().then((r) => {
      if (this.disposed || !r) return;
      this.rating = r;
      this.render();
    });
  }

  /** 快速匹配等级分 */
  private ratingCard(): HTMLElement {
    const r = this.rating;
    const value = r?.r ?? START_RATING;
    const sub = !r || r.n === 0 ? t('ratingNone') : r.n < PROVISIONAL_GAMES ? t('ratingProv', { n: r.n, total: PROVISIONAL_GAMES }) : t('ratingGames', { n: r.n });
    return h(
      'section',
      { class: 'rating-card', 'data-rating': String(value) },
      h('span', { class: 'rating-label', text: t('ratingTitle') }),
      h('span', { class: 'rating-value', text: String(value) }),
      h('span', { class: 'rating-sub', text: sub }),
      h('button', { type: 'button', class: 'btn line-btn', text: t('quickMatch'), on: { click: () => this.nav('/match') } }),
    );
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    this.disposed = true;
  }

  /** 改设置：只存下来，开关和选项在原地自己变，不重画整页 */
  private set(patch: Partial<Settings>): void {
    updateSettings(patch);
  }

  private sw(label: string, sub: string | null, key: 'confirm' | 'sound' | 'vibrate' | 'coords'): HTMLElement {
    const on = settings()[key];
    return h(
      'div',
      { class: 'set-row' },
      h('span', { class: 'set-label' }, h('span', { text: label }), sub ? h('span', { class: 'set-sub', text: sub }) : null),
      h(
        'button',
        {
          type: 'button',
          role: 'switch',
          class: on ? 'sw on' : 'sw',
          'aria-checked': on ? 'true' : 'false',
          'aria-label': label,
          'data-setting': key,
          on: {
            click: (e: MouseEvent) => {
              const btn = e.currentTarget as HTMLElement;
              const next = !settings()[key];
              btn.classList.toggle('on', next);
              btn.setAttribute('aria-checked', next ? 'true' : 'false');
              this.set({ [key]: next });
            },
          },
        },
      ),
    );
  }

  private seg<T extends string>(label: string, current: T, options: { value: T; text: string }[], pick: (v: T) => void): HTMLElement {
    return h(
      'div',
      { class: 'set-row' },
      h('span', { class: 'set-label' }, h('span', { text: label })),
      h(
        'div',
        { class: 'segmented small', role: 'group', 'aria-label': label },
        ...options.map((o) =>
          h('button', {
            type: 'button',
            class: o.value === current ? 'seg on' : 'seg',
            'aria-pressed': o.value === current ? 'true' : 'false',
            text: o.text,
            on: {
              click: (e: MouseEvent) => {
                const btn = e.currentTarget as HTMLElement;
                if (selectSeg(btn.parentElement!, btn)) pick(o.value);
              },
            },
          }),
        ),
      ),
    );
  }

  private header(): HTMLElement {
    const st = settings();
    const name = st.nickname;
    const recs = listRecords();
    // 分棋种：五子棋 12 局 · 胜 5 ｜ 围棋 3 局 · 胜 1（某个棋种没下过就不写）
    const by = (go: boolean) => {
      const list = recs.filter((r) => (r.game === 'go') === go);
      const w = list.filter((r) => r.me !== undefined && outcome(r) === 'win').length;
      return list.length ? t('meStatsBy', { g: go ? t('gameGo') : t('gameGomoku'), n: list.length, w }) : '';
    };
    const stats = [by(false), by(true)].filter(Boolean).join(' ｜ ') || t('meStats', { n: 0, w: 0 });
    if (this.editing) {
      const input = h('input', { class: 'name-input', type: 'text', maxlength: NAME_MAX * 2, value: name ?? '', 'aria-label': t('nickname'), enterkeyhint: 'done' });
      const save = () => {
        const v = cleanName(input.value);
        this.editing = false;
        if (v) updateSettings({ nickname: v });
        this.render();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') {
          this.editing = false;
          this.render();
        }
      });
      requestAnimationFrame(() => input.focus());
      return h(
        'header',
        { class: 'me-head' },
        h('span', { class: 'me-avatar', 'aria-hidden': 'true', text: [...(name ?? '墨')][0] }),
        h('div', { class: 'me-edit' }, input, h('button', { type: 'button', class: 'btn seal-btn', text: t('save'), on: { click: save } })),
      );
    }
    return h(
      'header',
      { class: 'me-head' },
      h('span', { class: 'me-avatar', 'aria-hidden': 'true', text: [...(name ?? '墨')][0] }),
      h(
        'div',
        { class: 'me-id' },
        h(
          'p',
          { class: 'me-name' },
          name ?? t('noName'),
          h('button', {
            type: 'button',
            class: 'text-btn red',
            'data-action': 'rename',
            text: name ? t('rename') : t('setName'),
            on: {
              click: () => {
                this.editing = true;
                this.render();
              },
            },
          }),
        ),
        h('p', { class: 'muted', text: stats }),
      ),
    );
  }

  private boards(): HTMLElement {
    const cur = settings().board;
    const card = (v: BoardStyle, label: string) =>
      h(
        'button',
        {
          type: 'button',
          class: v === cur ? 'board-pick on' : 'board-pick',
          'aria-pressed': v === cur ? 'true' : 'false',
          'data-board': v,
          on: {
            click: (e: MouseEvent) => {
              const btn = e.currentTarget as HTMLElement;
              for (const b of btn.parentElement!.children) {
                b.classList.toggle('on', b === btn);
                b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
              }
              this.set({ board: v });
            },
          },
        },
        h('span', { class: `swatch ${v}` }, h('span', { class: 'sw-b' }), h('span', { class: 'sw-w' })),
        h('span', { class: 'pick-label', text: label }),
      );
    return h(
      'section',
      { class: 'me-sec' },
      h('p', { class: 'sec-title', text: t('boardStyle') }),
      h('div', { class: 'board-picks' }, card('paper', t('boardPaper')), card('wood', t('boardWood')), card('night', t('boardNight'))),
      h('p', { class: 'set-sub board-note', text: t('boardBoth') }),
    );
  }

  private render(): void {
    const st = settings();
    this.el.replaceChildren(
      this.header(),
      this.ratingCard(),
      h('p', { class: 'me-note', text: t('meNote') }),
      this.boards(),
      h(
        'section',
        { class: 'set-list' },
        this.sw(t('confirmMoves'), t('confirmSub'), 'confirm'),
        this.sw(t('soundSetting'), null, 'sound'),
        this.sw(t('vibrate'), t('vibrateSub'), 'vibrate'),
        this.sw(t('showCoords'), null, 'coords'),
        this.seg(t('stoneStyle'), st.stones, [
          { value: 'yunzi', text: t('stonesYunzi') },
          { value: 'flat', text: t('stonesFlat') },
        ], (v) => this.set({ stones: v })),
        this.seg(t('theme'), st.theme, [
          { value: 'system', text: t('themeSystem') },
          { value: 'light', text: t('themeLight') },
          { value: 'dark', text: t('themeDark') },
        ], (v) => this.set({ theme: v })),
        this.seg<Lang>(t('languageSetting'), getLang(), [
          { value: 'zh', text: '中文' },
          { value: 'en', text: 'English' },
        ], (v) => setLang(v)),
      ),
      tabBar('me', this.nav),
    );
    document.title = `${t('tabMe')} · ${t('siteName')}`;
  }
}
