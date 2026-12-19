// 题库：五子棋"连续冲四取胜"题和吃子题，都由 scripts/puzzles/ 里的生成器从电脑自己对弈的棋局里挑出来。
// 题库按需加载（单独一个文件），只有打开题目页才下载。

export type PuzzleGame = 'gomoku' | 'go';
export type PuzzleLevel = 1 | 2 | 3;

export interface Puzzle {
  id: string;
  game: PuzzleGame;
  size: number;
  /** 黑子、白子；进攻方总是黑棋，黑先 */
  b: number[];
  w: number[];
  /** 最少几手（只算黑棋自己的手）：五子棋到连成五，吃子题到提掉 */
  steps: number;
  /** 一条正解：黑、白、黑…… */
  line: number[];
  /** 吃子题：要吃掉的那块棋里的一颗子、那块棋有几颗子 */
  target?: number;
  count?: number;
  level: PuzzleLevel;
}

interface RawGomoku {
  id: string;
  b: number[];
  w: number[];
  steps: number;
  line: number[];
}
interface RawGo extends RawGomoku {
  size: number;
  target: number;
  count: number;
}

/** 难度：五子棋 3 手入门、4–5 手进阶、6 手以上高手；吃子题 2 手入门、3 手进阶、4 手以上高手 */
export function levelOf(game: PuzzleGame, steps: number): PuzzleLevel {
  if (game === 'gomoku') return steps <= 3 ? 1 : steps <= 5 ? 2 : 3;
  return steps <= 2 ? 1 : steps === 3 ? 2 : 3;
}

let cache: Promise<Puzzle[]> | null = null;

export function loadPuzzles(): Promise<Puzzle[]> {
  cache ??= Promise.all([import('./gomoku.json'), import('./go.json')]).then(([g, c]) => [
    ...(g.default as RawGomoku[]).map((p): Puzzle => ({ ...p, game: 'gomoku', size: 15, level: levelOf('gomoku', p.steps) })),
    ...(c.default as RawGo[]).map((p): Puzzle => ({ ...p, game: 'go', level: levelOf('go', p.steps) })),
  ]);
  return cache;
}

/** 本地日期 2026-12-19 */
export function dayKey(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n));
}

function dayNumber(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/**
 * 每日一题：单日五子棋、双日吃子；周一到周三入门，周四周五进阶，周末高手。
 * 同一类题按日子轮着出，所有人同一天看到同一道题。
 */
export function dailyPuzzle(all: readonly Puzzle[], key = dayKey()): Puzzle | null {
  const n = dayNumber(key);
  const game: PuzzleGame = n % 2 === 0 ? 'gomoku' : 'go';
  const wd = new Date(Date.UTC(1970, 0, 1 + n)).getUTCDay();
  const level: PuzzleLevel = wd >= 1 && wd <= 3 ? 1 : wd === 4 || wd === 5 ? 2 : 3;
  let pool = all.filter((p) => p.game === game && p.level === level);
  if (!pool.length) pool = all.filter((p) => p.game === game);
  if (!pool.length) return null;
  // 同一类题每隔 2 天出一次：按出现的次数往下轮，用一个和题量互质的步长打散
  const k = Math.floor(n / 2);
  let step = 7;
  while (gcd(step, pool.length) !== 1) step++;
  return pool[(k * step) % pool.length];
}

function gcd(a: number, b: number): number {
  return b ? gcd(b, a % b) : a;
}
