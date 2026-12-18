// 本机玩家：随机编号（代替账号）和快速匹配等级分的本机副本。
// 等级分以服务器为准（按编号存），这里只是为了离线时也能显示。

const PID_KEY = 'qipan.pid';
const RATING_KEY = 'qipan.rating';

export function randomId(len: number, alphabet: string): string {
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

const PID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** 这台设备的玩家编号（第一次用时生成，之后一直不变） */
export function playerId(): string {
  try {
    const saved = localStorage.getItem(PID_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,64}$/.test(saved)) return saved;
    const id = randomId(24, PID_ALPHABET);
    localStorage.setItem(PID_KEY, id);
    return id;
  } catch {
    return randomId(24, PID_ALPHABET);
  }
}

export interface LocalRating {
  r: number;
  n: number;
}

export function loadRating(): LocalRating | null {
  try {
    const raw = localStorage.getItem(RATING_KEY);
    const v = raw ? (JSON.parse(raw) as LocalRating) : null;
    return v && typeof v.r === 'number' && typeof v.n === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function saveRating(v: LocalRating): void {
  try {
    localStorage.setItem(RATING_KEY, JSON.stringify({ r: v.r, n: v.n }));
  } catch {
    // 存不了不影响下棋
  }
}

/** 向服务器要最新的等级分（编号放在请求体里，不放网址）；失败就用本机副本 */
export async function fetchRating(): Promise<LocalRating | null> {
  try {
    const res = await fetch('/api/rating', { method: 'POST', body: JSON.stringify({ pid: playerId() }) });
    if (!res.ok) return loadRating();
    const v = (await res.json()) as LocalRating;
    saveRating(v);
    return v;
  } catch {
    return loadRating();
  }
}
