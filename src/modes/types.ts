export interface Screen {
  el: HTMLElement;
  /** 语言切换后重画文字 */
  rerender(): void;
  /** 离开页面时释放资源（AI 线程、联机连接） */
  dispose(): void;
}

export type Navigate = (path: string) => void;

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
