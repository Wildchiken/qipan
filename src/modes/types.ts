export interface Screen {
  el: HTMLElement;
  /** 左上角的返回去哪一页。有它才能用手指往右拖着返回 */
  readonly back?: string;
  /** 棋盘只看不下（棋谱、复盘）：在棋盘上也能往右拖着返回 */
  readonly quiet?: boolean;
  /** 语言切换后重画文字 */
  rerender(): void;
  /** 离开页面时释放资源（AI 线程、联机连接） */
  dispose(): void;
}

/** replace：顶替当前这一页（返回时不再回到它） */
export type Navigate = (path: string, replace?: boolean) => void;

/** 返回上一页；直接打开链接进来的没有上一页，就去 fallback */
export function goBack(nav: Navigate, fallback: string): void {
  if (typeof history.state?.i === 'number' && history.state.i > 0) history.back();
  else nav(fallback);
}

export function readJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeJSON(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 无痕模式等情况存不了，不影响当前对局
  }
}

export function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // 同上
  }
}

export const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
