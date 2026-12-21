// 五子棋规则。浏览器、AI 和联机服务器共用这一份，保证三边判定一致。
// 自由规则：黑先，连成五子或更多即胜。
// 职业规则（renju）：黑棋只有正好五子才算赢，并且不能下三三、四四、长连（禁手）；白棋不受限制。

export const SIZE = 15;
export const EMPTY = 0;
export const BLACK = 1;
export const WHITE = 2;
export type Color = 1 | 2;
export type Cell = 0 | 1 | 2;

export type Rule = 'free' | 'renju';

/** five 连五；draw 下满；resign 认输；timeout 超时；abandon 掉线太久；agreed 同意和棋；aborted 有人没进来，对局取消 */
export type EndReason = 'five' | 'draw' | 'resign' | 'timeout' | 'abandon' | 'agreed' | 'aborted' | 'capture' | 'noMoves' | 'score';

export interface GameResult {
  /** 0 表示和棋 */
  winner: 0 | Color;
  reason: EndReason;
  /** 五连的格子（用于高亮），只有 reason 为 five 时有 */
  line?: number[];
  /** 完整围棋数子：赢了几子（含贴子） */
  margin?: number;
}

export const other = (c: Color): Color => (c === BLACK ? WHITE : BLACK);

/** 第 n 手（从 0 开始）由谁下：黑先 */
export const colorOfMove = (n: number): Color => (n % 2 === 0 ? BLACK : WHITE);

/** 悔棋：退到 c 自己上一手之前（对方的应手一起退），返回剩下的棋谱 */
export function backTo(moves: readonly number[], c: Color): number[] {
  let n = moves.length;
  while (n > 0 && colorOfMove(n - 1) !== c) n--;
  return moves.slice(0, Math.max(0, n - 1));
}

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

/** 如果 idx 处的棋子参与了五连（或更长），返回这条线上的所有格子。
 *  职业规则下黑棋只认正好五子（长连不算赢）。 */
export function fiveThrough(board: ArrayLike<number>, idx: number, size = SIZE, rule: Rule = 'free'): number[] | null {
  const c = board[idx];
  if (c !== BLACK && c !== WHITE) return null;
  const exact = rule === 'renju' && c === BLACK;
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
    if (exact ? line.length === 5 : line.length >= 5) return line.sort((a, b) => a - b);
  }
  return null;
}

export interface Replay {
  board: Uint8Array;
  result: GameResult | null;
}

/** 按棋谱重放，校验每一步，返回棋盘和结果。棋谱不合法时抛错。
 *  （禁手由下棋的一方在落子前检查，这里不再逐手查，保证老棋谱照样能打开。） */
export function replay(moves: readonly number[], size = SIZE, rule: Rule = 'free'): Replay {
  const board = new Uint8Array(size * size);
  let result: GameResult | null = null;
  moves.forEach((m, n) => {
    if (result) throw new Error(`第 ${n + 1} 手在对局结束后`);
    if (!Number.isInteger(m) || m < 0 || m >= size * size) throw new Error(`第 ${n + 1} 手越界`);
    if (board[m] !== EMPTY) throw new Error(`第 ${n + 1} 手落在已有棋子的位置`);
    const c = colorOfMove(n);
    board[m] = c;
    const line = fiveThrough(board, m, size, rule);
    if (line) result = { winner: c, reason: 'five', line };
    else if (n + 1 === size * size) result = { winner: 0, reason: 'draw' };
  });
  return { board, result };
}

/** 判断下一手能否落在 idx */
export function canPlay(board: ArrayLike<number>, idx: number, size = SIZE): boolean {
  return Number.isInteger(idx) && idx >= 0 && idx < size * size && board[idx] === EMPTY;
}

// ---------- 禁手（只对黑棋） ----------

export type Forbidden = 'overline' | 'four-four' | 'three-three';

/** 沿一个方向，从 idx 起数连续黑子（含 idx 本身）的两端长度 */
function runAt(board: ArrayLike<number>, idx: number, dx: number, dy: number, size: number): [number, number] {
  const x0 = idx % size;
  const y0 = (idx - x0) / size;
  const count = (s: number) => {
    let k = 0;
    let x = x0 + dx * s;
    let y = y0 + dy * s;
    while (x >= 0 && y >= 0 && x < size && y < size && board[y * size + x] === BLACK) {
      k++;
      x += dx * s;
      y += dy * s;
    }
    return k;
  };
  return [count(-1), count(1)];
}

/** 这条线上，从 idx 起偏移 k 格的格子（出界返回 -1） */
function along(idx: number, dx: number, dy: number, k: number, size: number): number {
  const x = (idx % size) + dx * k;
  const y = Math.floor(idx / size) + dy * k;
  return x >= 0 && y >= 0 && x < size && y < size ? y * size + x : -1;
}

/** idx（已放黑子）在这个方向上正好连成五子 */
function exactFive(board: ArrayLike<number>, idx: number, dx: number, dy: number, size: number): boolean {
  const [a, b] = runAt(board, idx, dx, dy, size);
  return a + b + 1 === 5;
}

/** 在空点 q 放黑子后，这个方向上能否和 p 一起正好连五 */
function fivePointFor(board: Uint8Array, p: number, q: number, dx: number, dy: number, size: number): boolean {
  board[q] = BLACK;
  let ok = false;
  const [a, b] = runAt(board, q, dx, dy, size);
  if (a + b + 1 === 5) {
    // 这五子要包含 p
    for (let k = -a; k <= b; k++) if (along(q, dx, dy, k, size) === p) ok = true;
  }
  board[q] = EMPTY;
  return ok;
}

/** p 已放黑子：这个方向上有几个"四"（同一条线上的两个四要分别算） */
function foursInDir(board: Uint8Array, p: number, dx: number, dy: number, size: number): number {
  const pts: number[] = [];
  for (let k = -4; k <= 4; k++) {
    if (k === 0) continue;
    const q = along(p, dx, dy, k, size);
    if (q >= 0 && board[q] === EMPTY && fivePointFor(board, p, q, dx, dy, size)) pts.push(k);
  }
  if (pts.length === 2 && Math.abs(pts[0] - pts[1]) === 5) return 1; // 活四：两头都能成五，只算一个四
  return pts.length;
}

/** p、q 都已放黑子：这个方向上 p 和 q 是否在同一个"活四"里（四子相连、两头都能正好成五） */
function straightFour(board: Uint8Array, p: number, q: number, dx: number, dy: number, size: number): boolean {
  const [a, b] = runAt(board, p, dx, dy, size);
  if (a + b + 1 !== 4) return false;
  let hasQ = false;
  for (let k = -a; k <= b; k++) if (along(p, dx, dy, k, size) === q) hasQ = true;
  if (!hasQ) return false;
  const e1 = along(p, dx, dy, -a - 1, size);
  const e2 = along(p, dx, dy, b + 1, size);
  if (e1 < 0 || e2 < 0 || board[e1] !== EMPTY || board[e2] !== EMPTY) return false;
  return fivePointFor(board, p, e1, dx, dy, size) && fivePointFor(board, p, e2, dx, dy, size);
}

/** p 已放黑子：这个方向上是不是"活三"（再下一手能成活四，并且那一手本身不是禁手） */
function openThreeInDir(board: Uint8Array, p: number, dx: number, dy: number, size: number, depth: number): boolean {
  for (let k = -4; k <= 4; k++) {
    if (k === 0) continue;
    const q = along(p, dx, dy, k, size);
    if (q < 0 || board[q] !== EMPTY) continue;
    board[q] = BLACK;
    const four = straightFour(board, p, q, dx, dy, size);
    board[q] = EMPTY;
    if (four && !forbiddenOn(board, q, size, depth + 1)) return true;
  }
  return false;
}

function forbiddenOn(board: Uint8Array, idx: number, size: number, depth: number): Forbidden | null {
  if (board[idx] !== EMPTY) return null;
  board[idx] = BLACK;
  try {
    let five = false;
    let over = false;
    for (const [dx, dy] of DIRS) {
      if (exactFive(board, idx, dx, dy, size)) five = true;
      else {
        const [a, b] = runAt(board, idx, dx, dy, size);
        if (a + b + 1 > 5) over = true;
      }
    }
    if (five) return null; // 成五优先
    if (over) return 'overline';
    let fours = 0;
    for (const [dx, dy] of DIRS) fours += foursInDir(board, idx, dx, dy, size);
    if (fours >= 2) return 'four-four';
    // 递归太深的情况实战里几乎不出现，到这里就不再细究活三是否"真活"
    if (depth > 6) return null;
    let threes = 0;
    for (const [dx, dy] of DIRS) {
      if (openThreeInDir(board, idx, dx, dy, size, depth)) threes++;
      if (threes >= 2) return 'three-three';
    }
    return null;
  } finally {
    board[idx] = EMPTY;
  }
}

/** 黑棋下在 idx 是不是禁手（idx 必须是空点）。成五优先于禁手。 */
export function forbiddenAt(board: ArrayLike<number>, idx: number, size = SIZE): Forbidden | null {
  const b = board instanceof Uint8Array ? board : Uint8Array.from(board);
  return forbiddenOn(b, idx, size, 0);
}

/** 所有禁手点（显示 × 用）。只看已有黑子附近，快得多。 */
export function forbiddenPoints(board: ArrayLike<number>, size = SIZE): number[] {
  const b = Uint8Array.from(board);
  const out: number[] = [];
  const near = new Uint8Array(size * size);
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== BLACK) continue;
    for (const [dx, dy] of DIRS) {
      for (let k = -4; k <= 4; k++) {
        const q = along(i, dx, dy, k, size);
        if (q >= 0) near[q] = 1;
      }
    }
  }
  for (let i = 0; i < b.length; i++) if (near[i] && b[i] === EMPTY && forbiddenOn(b, i, size, 0)) out.push(i);
  return out;
}

/** 按规则判断 color 这一方能否下在 idx */
export function legalFor(board: ArrayLike<number>, idx: number, color: Color, rule: Rule, size = SIZE): boolean {
  if (!canPlay(board, idx, size)) return false;
  return !(rule === 'renju' && color === BLACK && forbiddenAt(board, idx, size));
}
