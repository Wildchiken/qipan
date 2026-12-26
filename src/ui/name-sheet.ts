// 联机时给对手看的名字：不弹窗、不拦人。第一次联机自动起一个雅一点的名字，
// 想改在等待页或"我的"里改。名字只存在本机。

import { getLang } from '../i18n.ts';
import { settings, updateSettings } from '../store/settings.ts';

/** 随机给一个雅一点的默认名 */
export function suggestName(): string {
  const pick = (x: string[]) => x[Math.floor(Math.random() * x.length)];
  if (getLang() !== 'zh') return `${pick(['Calm', 'Still', 'Misty', 'Quiet', 'Inky', 'Snowy'])} ${pick(['Pine', 'Stone', 'Brook', 'Moon', 'Plum', 'Cloud'])}`;
  const a = ['云', '松', '竹', '石', '溪', '墨', '砚', '桐', '雪', '梅', '泉', '月'];
  const b = ['中客', '下客', '间人', '守', '隐', '樵', '生', '翁'];
  return pick(a) + pick(b);
}

/** 现在的名字；还没有就起一个存下来 */
export function ensureNickname(): string {
  const now = settings().nickname;
  if (now) return now;
  const name = suggestName();
  updateSettings({ nickname: name });
  return name;
}
