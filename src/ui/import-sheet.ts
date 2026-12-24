// AI 分析的「导入」：先是自己下过的棋，点一盘就进来；下面可以粘贴棋谱或链接、打开棋谱文件。

import { h } from './dom.ts';
import { icon } from './icons.ts';
import { recordArt, recordTitle } from './records.ts';
import { t } from '../i18n.ts';
import { SIZE, WHITE, BLACK } from '../game/rules.ts';
import { listRecords, type GameRecord } from '../store/records.ts';
import { sideName, sourceFromRecord } from '../modes/game-source.ts';
import { whenText } from '../modes/format.ts';
import { decodeText, lineOf, parseGame, type ImportError, type Line } from '../lab/import.ts';

/** 这一页能分析的：五子棋，或者完整围棋（吃子练习的胜负规则不同） */
const fits = (r: GameRecord, game: Line['game']): boolean => r.moves.length > 0 && (game === 'go' ? r.game === 'go' && r.go?.target === 0 : r.game !== 'go');

function lineFromRecord(r: GameRecord): Line {
  const src = sourceFromRecord(r);
  const names = { black: sideName(src, BLACK), white: sideName(src, WHITE) };
  return lineOf(src.go ? 'go' : 'gomoku', src.go?.size ?? SIZE, src.moves, { ...names, rule: src.rule, openEnd: src.openEnd });
}

export const importErrorText = (e: ImportError): string => t(({ capture: 'impCapture', size: 'impSize', empty: 'impEmpty', unknown: 'impUnknown' } as const)[e]);

/** 打开一个棋谱文件；太大的不会是棋谱 */
export async function readGameFile(f: File, now: { game: Line['game']; size: number }): Promise<Line | ImportError> {
  if (f.size > 2_000_000) return 'unknown';
  try {
    return parseGame(decodeText(await f.arrayBuffer()), now);
  } catch {
    return 'unknown';
  }
}

export function openImportSheet(host: HTMLElement, now: { game: Line['game']; size: number }, onLine: (l: Line) => void, error?: ImportError): void {
  const msg = h('p', { class: 'imp-msg', role: 'alert' });
  const show = (e: ImportError) => (msg.textContent = importErrorText(e));
  const take = (r: Line | ImportError) => {
    if (typeof r === 'string') return show(r);
    close();
    onLine(r);
  };

  const list = listRecords().filter((r) => fits(r, now.game));
  const rows = list.map((r) =>
    h(
      'button',
      { type: 'button', class: 'rec', on: { click: () => take(lineFromRecord(r)) } },
      h('span', { class: 'rec-art' }, recordArt(r)),
      h(
        'span',
        { class: 'rec-text' },
        h('span', { class: 'rec-title', text: recordTitle(r) }),
        h('span', { class: 'rec-meta', text: [r.game === 'go' && r.go ? t('goSizeName', { n: r.go.size }) : '', t('movesCount', { n: r.moves.length }), whenText(r.endedAt)].filter(Boolean).join(' · ') }),
      ),
    ),
  );

  const text = h('input', { class: 'imp-text', type: 'text', placeholder: t('impPaste'), 'aria-label': t('impPaste'), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  text.addEventListener('input', (e) => {
    msg.textContent = '';
    // 粘进来就直接读，不用再点一下；自己打字的等按回车
    if ((e as InputEvent).inputType === 'insertFromPaste' && text.value.trim()) take(parseGame(text.value, now));
  });
  const form = h('form', { class: 'imp-form', on: { submit: (e) => (e.preventDefault(), text.value.trim() && take(parseGame(text.value, now))) } }, text);
  const file = h('input', { type: 'file', hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  file.addEventListener('change', () => {
    const f = file.files?.[0];
    file.value = '';
    if (f) void readGameFile(f, now).then(take);
  });

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    scrim.classList.add('leaving');
    setTimeout(() => scrim.remove(), 180);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !scrim.isConnected) return;
    e.stopPropagation();
    close();
  };
  document.addEventListener('keydown', onKey, true);

  const scrim = h(
    'div',
    { class: 'sheet-scrim', on: { click: (e) => e.target === scrim && close() } },
    h(
      'div',
      { class: 'sheet import-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'imp-title' },
      h('div', { class: 'sheet-head' }, h('p', { class: 'sheet-title', id: 'imp-title', text: t('impTitle') }), h('button', { type: 'button', class: 'icon-btn', 'aria-label': t('close'), on: { click: close } }, icon('close'))),
      rows.length ? h('div', { class: 'imp-list', role: 'group', 'aria-label': t('impMine') }, ...rows) : h('p', { class: 'sheet-sub', text: t(now.game === 'go' ? 'impNoneGo' : 'impNone') }),
      h('div', { class: 'imp-more' }, form, h('button', { type: 'button', class: 'btn line-btn', text: t('impFile'), on: { click: () => file.click() } }), file),
      msg,
    ),
  );
  host.append(scrim);
  if (error) show(error);
}
