// 首页那颗棋子停在哪、多大、什么颜色：全站只有这一份。首页自己照它摆（home.ts），
// 从 Mostone 主页过来之前也由它回答（src/relay-page.ts）。山拉高、换构图只改这里和 home.css 的 .peak-home（tests/seat.test.ts 会对）。

import { HOME } from '../ink/scene.ts';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 横着的屏幕，和 CSS 里的 min-aspect-ratio: 6/5 是同一条线 */
export const wideAt = (W: number, H: number): boolean => W / H >= 1.2;

/** 山摆在屏幕哪里 */
export function hillAt(W: number, H: number): { y: number; w: number; h: number } {
  if (wideAt(W, H)) return { y: 0, w: W, h: H };
  return H < 700 ? { y: 58, w: W, h: H * 0.49 } : { y: Math.max(H * 0.055, 48), w: W, h: H * 0.55 };
}

/** 电脑一共几级：山脊上有几处落脚点就是几级 */
export const LEVEL_COUNT = HOME.wide.stops.length;

/** 山脊上的一点：v 从 0（第一级）到 LEVEL_COUNT − 1（山顶），返回在山图里的比例 */
export function ridge(v: number, wide: boolean): [number, number] {
  const s = wide ? HOME.wide.stops : HOME.tall.stops;
  const i = Math.max(0, Math.min(LEVEL_COUNT - 2, Math.floor(v)));
  const t = v - i;
  return [s[i][0] + (s[i + 1][0] - s[i][0]) * t, s[i][1] + (s[i + 1][1] - s[i][1]) * t];
}

/** 棋子多大 */
export const stoneAt = (W: number, H: number): number => (wideAt(W, H) ? clamp((50 * H) / 900, 28, 58) : 28);

/** 棋子的圆心（屏幕像素） */
export function seatAt(W: number, H: number, v: number): [number, number] {
  const hill = hillAt(W, H);
  const [x, y] = ridge(v, wideAt(W, H));
  return [x * hill.w, hill.y + y * hill.h];
}

function read(key: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** 打开首页会看到什么：哪种棋、第几级（从 0 起）、执白吗、深色吗。直接读存档，不带上整个对局的代码 */
export function savedLook(): { go: boolean; v: number; white: boolean; dark: boolean } {
  let go = false;
  try {
    go = localStorage.getItem('qipan.lastGame') === 'go';
  } catch {
    // 读不到就当没来过
  }
  const s = read(go ? 'qipan.go.settings' : 'qipan.ai.settings');
  const level = Number(go ? s.fullLevel : s.level);
  const { theme } = read('qipan.settings');
  return {
    go,
    v: Number.isInteger(level) && level >= 1 && level <= LEVEL_COUNT ? level - 1 : 0,
    white: !go && s.color === 'white',
    dark: theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches),
  };
}

/** 交接时那颗纯色的子：填充和描边。index.html 里的 .relay-dot 是同一组 */
export const DOT = {
  light: { paper: '#f3f5f5', black: ['#1b1d1e', ''], white: ['#fdfefe', '#1b1d1e'] },
  dark: { paper: '#101315', black: ['#0b0d0e', '#c9cccc'], white: ['#dfe3e4', ''] },
} as const;
