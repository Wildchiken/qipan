// 本机偏好：不登录，全部存在这台设备的 localStorage 里。

import { isCoarsePointer } from '../ui/dom.ts';
import { cleanName } from '../shared/protocol.ts';

export type BoardStyle = 'paper' | 'wood' | 'night';
export type StoneStyle = 'yunzi' | 'flat';
export type Theme = 'system' | 'light' | 'dark';

export interface Settings {
  sound: boolean;
  confirm: boolean;
  vibrate: boolean;
  coords: boolean;
  board: BoardStyle;
  stones: StoneStyle;
  theme: Theme;
  /** 联机时给对方看的名字；没取过是 null */
  nickname: string | null;
}

const KEY = 'qipan.settings';
const listeners = new Set<() => void>();

function readLegacyFlag(key: string): boolean | null {
  try {
    const v = localStorage.getItem(key);
    if (v === '1') return true;
    if (v === '0') return false;
  } catch {
    // 读不到
  }
  return null;
}

function defaults(): Settings {
  return {
    sound: readLegacyFlag('qipan.sound') ?? true,
    confirm: readLegacyFlag('qipan.confirm') ?? isCoarsePointer(),
    vibrate: true,
    coords: false,
    board: 'paper',
    stones: 'yunzi',
    theme: 'system',
    nickname: null,
  };
}

function load(): Settings {
  const base = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const s = JSON.parse(raw) as Partial<Settings>;
    return {
      sound: typeof s.sound === 'boolean' ? s.sound : base.sound,
      confirm: typeof s.confirm === 'boolean' ? s.confirm : base.confirm,
      vibrate: typeof s.vibrate === 'boolean' ? s.vibrate : base.vibrate,
      coords: typeof s.coords === 'boolean' ? s.coords : base.coords,
      board: s.board === 'wood' || s.board === 'night' ? s.board : 'paper',
      stones: s.stones === 'flat' ? 'flat' : 'yunzi',
      theme: s.theme === 'light' || s.theme === 'dark' ? s.theme : 'system',
      nickname: cleanName(s.nickname),
    };
  } catch {
    return base;
  }
}

let current: Settings = load();

export function settings(): Readonly<Settings> {
  return current;
}

export function updateSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // 存不了就只在这次打开时生效
  }
  applyTheme();
  listeners.forEach((fn) => fn());
}

export function onSettingsChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export { NAME_MAX } from '../shared/protocol.ts';

/** 深浅色：写在 <html data-theme>，CSS 按它选配色 */
export function applyTheme(): void {
  const root = document.documentElement;
  const t = current.theme;
  const dark = t === 'dark' || (t === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  root.dataset.theme = dark ? 'dark' : 'light';
  const meta = document.querySelector('meta[name="theme-color"]:not([media])') ?? document.createElement('meta');
  meta.setAttribute('name', 'theme-color');
  meta.setAttribute('content', dark ? '#141310' : '#f1eadb');
  if (!meta.parentNode) document.head.append(meta);
}

window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (current.theme === 'system') applyTheme();
});
