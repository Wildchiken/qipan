// 五子棋规则（自由规则：黑先，连成五子或更多即胜）。
// 浏览器、AI 和联机服务器共用这一份，保证三边判定一致。

export const SIZE = 15;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export type Color = 1 | 2;
export type Cell = 0 | 1 | 2;

export type EndReason = 'five' | 'draw' | 'resign';

export interface GameResult {
  /** 0 表示和棋 */
  winner: 0 | Color;
  reason: EndReason;
  /** 五连的格子（用于高亮），只有 reason 为 five 时有 */
  line?: number[];
}

export const other = (c: Color): Color => (c === BLACK ? WHITE : BLACK);

/** 第 n 手（从 0 开始）由谁下：黑先 */
export const colorOfMove = (n: number): Color => (n % 2 === 0 ? BLACK : WHITE);

export const toIndex = (x: number, y: number, size = SIZE): number => y * size + x;
export const toXY = (i: number, size = SIZE): [number, number] => [i % size, Math.floor(i / size)];

const LETTERS = 'ABCDEFGHJKLMNOPQRST';

/** 棋谱坐标，例如 H8（列字母跳过 I，行从下往上数） */
export function coordName(i: number, size = SIZE): string {
  const [x, y] = toXY(i, size);
  return `${LETTERS[x]}${size - y}`;
}

const DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
];

/** 如果 idx 处的棋子参与了五连（或更长），返回这条线上的所有格子 */
export function fiveThrough(board: ArrayLike<number>, idx: number, size = SIZE): number[] | null {
  const c = board[idx];
  if (c !== BLACK && c !== WHITE) return null;
  const [x0, y0] = toXY(idx, size);
  for (const [dx, dy] of DIRS) {
    const line = [idx];
    for (const s of [1, -1]) {
      let x = x0 + dx * s;
      let y = y0 + dy * s;
      while (x >= 0 && y >= 0 && x < size && y < size && board[y * size + x] === c) {
        line.push(y * size + x);
        x += dx * s;
        y += dy * s;
      }
    }
    if (line.length >= 5) return line.sort((a, b) => a - b);
  }
  return null;
}

export interface Replay {
  board: Uint8Array;
  result: GameResult | null;
}

/** 按棋谱重放，校验每一步，返回棋盘和结果。棋谱不合法时抛错。 */
export function replay(moves: readonly number[], size = SIZE): Replay {
  const board = new Uint8Array(size * size);
  let result: GameResult | null = null;
  moves.forEach((m, n) => {
    if (result) throw new Error(`第 ${n + 1} 手在对局结束后`);
    if (!Number.isInteger(m) || m < 0 || m >= size * size) throw new Error(`第 ${n + 1} 手越界`);
    if (board[m] !== EMPTY) throw new Error(`第 ${n + 1} 手落在已有棋子的位置`);
    const c = colorOfMove(n);
    board[m] = c;
    const line = fiveThrough(board, m, size);
    if (line) result = { winner: c, reason: 'five', line };
    else if (n + 1 === size * size) result = { winner: 0, reason: 'draw' };
  });
  return { board, result };
}

/** 判断下一手能否落在 idx */
export function canPlay(board: ArrayLike<number>, idx: number, size = SIZE): boolean {
  return Number.isInteger(idx) && idx >= 0 && idx < size * size && board[idx] === EMPTY;
}
