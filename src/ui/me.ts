// "我的"：昵称和本机设置。不注册，全部存在这台设备上。

import { FULL_LEVELS } from '../go/katago/engine.ts';
import { h } from './dom.ts';
import { selectSeg } from './home.ts';
import { icon } from './icons.ts';
import { makeBackup, parseBackup, restoreBackup } from '../store/backup.ts';
import { tabBar } from './tabbar.ts';
import { getLang, levelName, setLang, t, type Lang } from '../i18n.ts';
import { cleanName } from '../shared/protocol.ts';
import { NAME_MAX, settings, updateSettings, type BoardStyle, type Settings } from '../store/settings.ts';
import { listRecords, outcome } from '../store/records.ts';
import { levelStat, type AIGame } from '../modes/turning.ts';
import { fullLevelName, goLevelName } from '../go/view.ts';
import type { Navigate, Screen } from '../modes/types.ts';
import { install, installWay, onInstallChange } from '../store/install.ts';
import { fetchRating, loadRating, type LocalRating } from '../store/player.ts';
import { PROVISIONAL_GAMES, START_RATING } from '../shared/protocol.ts';

export class MeScreen implements Screen {
  readonly el = h('main', { class: 'page me' });
  private editing = false;
  private backupMsg = '';
  private rating: LocalRating | null = loadRating();
  private disposed = false;
  private readonly unwatch = onInstallChange(() => this.render());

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
    this.unwatch();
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

  /** 和电脑下的分档战绩：只列下过的档 */
  private levels(): HTMLElement | null {
    const recs = listRecords();
    const games: [AIGame, string, number, (l: number) => string][] = [
      ['gomoku', t('gameGomoku'), 5, levelName],
      ['capture', t('goTitle'), 3, goLevelName],
      ['full', t('gameGo'), FULL_LEVELS.length, fullLevelName],
    ];
    const rows = games.flatMap(([game, title, max, name]) =>
      Array.from({ length: max }, (_, i) => ({ i: i + 1, s: levelStat(recs, game, i + 1) }))
        .filter(({ s }) => s.w + s.l + s.d > 0)
        .map(({ i, s }) =>
          h(
            'div',
            { class: 'lv-row', 'data-level': `${game}-${i}` },
            h('span', { text: `${title} · ${name(i)}` }),
            h('span', { class: 'lv-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round((s.w / (s.w + s.l + s.d)) * 100)}%` })),
            h('span', { class: 'lv-num', text: t('meLevelLine', { w: s.w, x: s.l }) + (s.d ? t('recDraws', { d: s.d }) : '') }),
          ),
        ),
    );
    return rows.length ? h('section', { class: 'me-sec' }, h('p', { class: 'sec-title', text: t('meLevels') }), ...rows) : null;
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

  /** 备份成一个文件（只在本机生成，不上传） */
  private exportBackup(): void {
    const d = new Date();
    const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const url = URL.createObjectURL(new Blob([makeBackup(localStorage, Date.now())], { type: 'application/json' }));
    const a = h('a', { href: url, download: `shoutan-${day}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.backupMsg = t('backupSaved');
    this.render();
  }

  private async importBackup(file: File): Promise<void> {
    const data = file.size < 10_000_000 ? parseBackup(await file.text()) : null;
    if (data) {
      try {
        restoreBackup(localStorage, data);
        location.reload();
        return;
      } catch {
        this.backupMsg = t('backupFull');
      }
    } else this.backupMsg = t('backupBad');
    this.render();
  }

  /** 安装到桌面；已经装了、浏览器不支持就没有这一行 */
  private installRow(): HTMLElement | null {
    const way = installWay();
    if (!way) return null;
    return h(
      'div',
      { class: 'set-row' },
      h('span', { class: 'set-label' }, h('span', { text: t('install') }), h('span', { class: 'set-sub', text: t(way === 'ios' ? 'installIos' : 'installSub') })),
      way === 'prompt' ? h('span', { class: 'set-btns' }, h('button', { type: 'button', class: 'btn line-btn', text: t('installDo'), on: { click: () => install() } })) : null,
    );
  }

  private dataSection(): HTMLElement {
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, 'aria-label': t('restore') }) as HTMLInputElement;
    file.addEventListener('change', () => {
      if (file.files?.[0]) void this.importBackup(file.files[0]);
    });
    const link = (label: string, sub: string, href: string) =>
      h('a', { class: 'set-row set-link', href, target: '_blank', rel: 'noopener' }, h('span', { class: 'set-label' }, h('span', { text: label }), h('span', { class: 'set-sub', text: sub })), icon('arrow'));
    return h(
      'section',
      { class: 'set-list' },
      this.installRow(),
      h(
        'div',
        { class: 'set-row' },
        h('span', { class: 'set-label' }, h('span', { text: t('backup') }), h('span', { class: 'set-sub', role: 'status', text: this.backupMsg || t('backupSub') })),
        h(
          'span',
          { class: 'set-btns' },
          h('button', { type: 'button', class: 'btn line-btn', 'data-action': 'backup', text: t('backupDo'), on: { click: () => this.exportBackup() } }),
          h('button', { type: 'button', class: 'btn line-btn', 'data-action': 'restore', text: t('restore'), on: { click: () => file.click() } }),
          file,
        ),
      ),
      link(t('feedback'), t('feedbackSub'), 'https://github.com/Wildchiken/qipan/issues'),
      link(t('source'), t('sourceSub'), 'https://github.com/Wildchiken/qipan'),
    );
  }

  private render(): void {
    const st = settings();
    const levels = this.levels();
    this.el.replaceChildren(
      this.header(),
      this.ratingCard(),
      ...(levels ? [levels] : []),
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
      this.dataSection(),
      tabBar('me', this.nav),
    );
    document.title = `${t('tabMe')} · ${t('siteName')}`;
  }
}
