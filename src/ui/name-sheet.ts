// 第一次联机时取个昵称：不注册，名字存在本机，只给对手看。

import { h } from './dom.ts';
import { t } from '../i18n.ts';
import { NAME_MAX, settings, updateSettings } from '../store/settings.ts';
import { cleanName } from '../shared/protocol.ts';

/** 随机给一个雅一点的默认名，用户可以直接用 */
function suggestName(): string {
  const a = ['云', '松', '竹', '石', '溪', '墨', '砚', '桐', '雪', '梅', '泉', '月'];
  const b = ['中客', '下客', '间人', '守', '隐', '樵', '生', '翁'];
  const pick = (x: string[]) => x[Math.floor(Math.random() * x.length)];
  return pick(a) + pick(b);
}

/** 弹出取名卡片；取好（或跳过）后回调。已经有名字就直接回调 */
export function ensureNickname(host: HTMLElement, done: () => void): void {
  if (settings().nickname) {
    done();
    return;
  }
  const input = h('input', {
    class: 'name-input',
    type: 'text',
    maxlength: NAME_MAX * 2,
    value: suggestName(),
    'aria-label': t('nickname'),
    autocomplete: 'nickname',
    enterkeyhint: 'done',
  });
  const finish = () => {
    const name = cleanName(input.value) ?? suggestName();
    updateSettings({ nickname: name });
    sheet.remove();
    done();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish();
  });
  const sheet = h(
    'div',
    { class: 'sheet-scrim' },
    h(
      'div',
      { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'name-title' },
      h('p', { class: 'sheet-title', id: 'name-title', text: t('pickName') }),
      h('p', { class: 'sheet-sub', text: t('pickNameSub') }),
      input,
      h('button', { type: 'button', class: 'btn seal-btn wide', text: t('ok'), on: { click: finish } }),
    ),
  );
  host.append(sheet);
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
}
