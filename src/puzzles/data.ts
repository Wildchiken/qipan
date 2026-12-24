// 题库：五子棋（冲四取胜、防守）和吃子围棋（吃子、逃子）的题，都由 scripts/puzzles/ 里的生成器
// 从电脑自己对弈的棋局里挑出来，再按量出来的难度从易到难排好（scripts/puzzles/ladder.ts）。
// 文件里的顺序就是闯关的顺序：每 10 题一章。题库按需加载，只有打开题目页才下载。

export type PuzzleGame = 'gomoku' | 'go';
export type PuzzleLevel = 1 | 2 | 3;
/** vcf：连续冲四取胜；defend：挡住对方的连续冲四；capture：吃掉圈起来的子；escape：救出圈起来的子 */
export type PuzzleKind = 'vcf' | 'defend' | 'capture' | 'escape';

/** 一章几题 */
export const CHAPTER = 10;

export interface Puzzle {
  id: string;
  game: PuzzleGame;
  size: number;
  /** 黑子、白子；进攻方总是黑棋，黑先 */
  b: number[];
  w: number[];
  kind: PuzzleKind;
  /** 冲四、吃子：最少几手（只算黑棋自己的手）到连成五 / 提掉；防守、逃子：不管的话对方几手得手 */
  steps: number;
  /** 玩家要下几手：冲四、吃子题就是 steps，防守、逃子题只下一手 */
  moves: number;
  /** 在本棋种题库里排第几（从 0 起，越往后越难）、第几章（从 0 起） */
  order: number;
  chapter: number;
  /** 一条正解：黑、白、黑…… */
  line: number[];
  /** 吃子题：要吃掉的那块棋里的一颗子、那块棋有几颗子 */
  target?: number;
  count?: number;
  /** 五子棋冲四题：第一手的其它赢法 [黑棋这手, 白棋最顽强的应手, 可选：黑棋再下一手的提示]；只有一个数的是离线没算完（离线算好，见 gomoku-alt.json） */
  alt?: number[][];
  level: PuzzleLevel;
}

interface RawGomoku {
  id: string;
  kind?: PuzzleKind;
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

/** 难度档：题库前 30% 入门，中间 40% 进阶，最后 30% 高手（每日一题按星期挑档用） */
export function levelAt(order: number, total: number): PuzzleLevel {
  const f = order / Math.max(1, total);
  return f < 0.3 ? 1 : f < 0.7 ? 2 : 3;
}

function ladder<T extends RawGomoku>(raw: T[], game: PuzzleGame, extra: (p: T) => Partial<Puzzle>): Puzzle[] {
  return raw.map((p, i) => {
    const kind = p.kind ?? (game === 'gomoku' ? 'vcf' : 'capture');
    return {
      size: 15,
      ...p,
      ...extra(p),
      game,
      kind,
      moves: kind === 'defend' || kind === 'escape' ? 1 : p.steps,
      order: i,
      chapter: Math.floor(i / CHAPTER),
      level: levelAt(i, raw.length),
    } as Puzzle;
  });
}

let cache: Promise<Puzzle[]> | null = null;
let ready: Puzzle[] | null = null;

/** 已经读过的当场给，换页时棋盘一挂上就在，动画才接得住；没读过的等读完 */
export function withPuzzles(ok: (all: Puzzle[]) => void, no: () => void): void {
  if (ready) ok(ready);
  else loadPuzzles().then((all) => ok((ready = all)), no);
}

export function loadPuzzles(): Promise<Puzzle[]> {
  cache ??= Promise.all([import('./gomoku.json'), import('./go.json'), import('./gomoku-alt.json')]).then(([g, c, a]) => [
    ...ladder(g.default as RawGomoku[], 'gomoku', (p) => ({ size: 15, alt: (a.default as Record<string, number[][]>)[p.id] ?? [] })),
    ...ladder(c.default as RawGo[], 'go', (p) => ({ size: p.size })),
  ]);
  // 没下载下来：下次再试，不要一直记着这次失败
  cache.catch(() => (cache = null));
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

/** 某棋种的一章：这一章的题（按顺序） */
export function chapterOf(all: readonly Puzzle[], game: PuzzleGame, chapter: number): Puzzle[] {
  return all.filter((p) => p.game === game && p.chapter === chapter);
}

/** 某棋种一共几章 */
export function chapterCount(all: readonly Puzzle[], game: PuzzleGame): number {
  let n = 0;
  for (const p of all) if (p.game === game) n = Math.max(n, p.chapter + 1);
  return n;
}
