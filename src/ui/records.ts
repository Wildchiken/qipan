// 棋谱页：本机保存的所有对局，点开逐手回放。

import { h } from './dom.ts';
import { miniBoard } from './board.ts';
import { hasPeak, rangeScene } from './scroll.ts';
import { tabBar } from './tabbar.ts';
import { emptyState } from './empty.ts';
import { levelName, t } from '../i18n.ts';
import { BLACK } from '../game/rules.ts';
import { listRecords, outcome, type GameRecord, type RecordMode } from '../store/records.ts';
import { whenText } from '../modes/format.ts';
import { replayGo } from '../go/rules.ts';
import { fullLevelName, goLevelName } from '../go/view.ts';
import type { Navigate, Screen } from '../modes/types.ts';

type Filter = 'all' | RecordMode | 'go';

export function recordTitle(r: GameRecord): string {
  if (r.mode === 'ai') return `${t('computerShort')} · ${r.game === 'go' ? (r.go?.target === 0 ? fullLevelName(r.level ?? 2) : goLevelName(r.level ?? 1)) : levelName(r.level ?? 2)}`;
  if (r.mode === 'online') return r.opponent ?? t('friend');
  return t('localTitle');
}

/** 棋谱的规则和时限：职业规则 · 3+2；自由规则不计时的老棋谱返回空 */
export function recordRuleText(r: GameRecord): string {
  if (r.game === 'go' && r.go) return `${r.go.target === 0 ? t('gameGo') : t('goTitle')} · ${t('goSizeName', { n: r.go.size })}${r.tc ? ` · ${r.tc}` : ''}`;
  if (r.mode === 'ai' && r.rule === 'renju') return t('ruleRenju');
  if (r.mode !== 'online') return '';
  const parts: string[] = [];
  if (r.rule === 'renju') parts.push(t('ruleRenju'));
  else if (r.tc) parts.push(t('ruleFree'));
  if (r.tc) parts.push(r.tc);
  return parts.join(' · ');
}

export function recordSeal(r: GameRecord): { text: string; cls: string } {
  const o = outcome(r);
  if (o === 'win') return { text: t('sealWin'), cls: 'stamp sm' };
  if (o === 'loss') return { text: t('sealLoss'), cls: 'stamp sm hollow' };
  if (o === 'draw') return { text: t('sealDraw'), cls: 'stamp sm grey' };
  return { text: t(o === 'black' ? 'sealBlack' : 'sealWhite'), cls: 'stamp sm two' };
}

export function recordArt(r: GameRecord): SVGElement | HTMLElement {
  return r.game === 'go' && r.go ? miniBoard(r.moves, r.go.size, replayGo(r.moves, r.go.size).board) : miniBoard(r.moves);
}

export class RecordsScreen implements Screen {
  readonly el = h('main', { class: 'page records' });
  private filter: Filter = 'all';

  constructor(private readonly nav: Navigate) {
    this.render();
  }

  rerender(): void {
    this.render();
  }

  dispose(): void {
    // 无
  }

  private render(): void {
    const all = listRecords();
    const list =
      this.filter === 'all' ? all : this.filter === 'go' ? all.filter((r) => r.game === 'go') : all.filter((r) => r.mode === this.filter && r.game !== 'go');
    const mine = all.filter((r) => r.me !== undefined);
    const win = mine.filter((r) => outcome(r) === 'win').length;
    const loss = mine.filter((r) => outcome(r) === 'loss').length;
    const draw = all.filter((r) => outcome(r) === 'draw').length;

    const chip = (f: Filter, label: string) =>
      h('button', {
        type: 'button',
        class: f === this.filter ? 'chip on' : 'chip',
        'aria-pressed': f === this.filter ? 'true' : 'false',
        text: label,
        on: {
          click: () => {
            this.filter = f;
            this.render();
          },
        },
      });

    const rows = list.map((r) => {
      const seal = recordSeal(r);
      const side = r.me === undefined ? '' : r.me === BLACK ? t('playsBlack') : t('playsWhite');
      const kind = r.mode === 'online' ? (r.rated ? t('matchShort') : t('onlineShort')) : '';
      const meta = [kind, r.retry ? t('retryTag') : '', recordRuleText(r), side, t('movesCount', { n: r.moves.length }), whenText(r.endedAt)].filter(Boolean).join(' · ');
      return h(
        'a',
        {
          href: `/records/${r.id}`,
          class: 'rec',
          on: {
            click: (e: MouseEvent) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              this.nav(`/records/${r.id}`);
            },
          },
        },
        h('span', { class: 'rec-art' }, recordArt(r)),
        h('span', { class: 'rec-text' }, h('span', { class: 'rec-title', text: recordTitle(r) }), h('span', { class: 'rec-meta', text: meta })),
        h('span', { class: seal.cls, 'aria-label': seal.text, text: seal.text }),
      );
    });

    const range = rangeScene(list, this.nav, recordTitle) ?? (list.some((r) => r.game !== 'go') && !all.some(hasPeak) ? h('p', { class: 'muted range-hint', text: t('rangeHint') }) : null);
    this.el.replaceChildren(
      h(
        'header',
        { class: 'page-head' },
        h('h1', { text: t('tabRecords') }),
        h('p', { class: 'muted', text: t('recordsSummary', { n: all.length, w: win, l: loss, d: draw }) }),
      ),
      ...(range ? [range] : []),
      h('div', { class: 'chips' }, chip('all', t('filterAll')), chip('ai', t('computerShort')), chip('online', t('onlineShort')), chip('local', t('localShort')), chip('go', t('gameGo'))),
      rows.length
        ? h('div', { class: 'rec-list' }, ...rows)
        : h('div', { class: 'empty' }, emptyState({ brush: t('emptyBrush'), text: t(all.length ? 'recordsNone' : 'recordsEmpty'), actions: [{ label: t('goPlay'), onClick: () => this.nav('/') }] })),
      tabBar('records', this.nav),
    );
    document.title = `${t('tabRecords')} · ${t('siteName')}`;
  }
}
