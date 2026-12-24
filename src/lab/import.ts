// AI 分析导入一盘棋：手谈的分享链接、SGF 棋谱（围棋软件通用的格式），或者一串坐标（H8 J9 …）。
// 都变成同一个样子：一串"谁下在哪"，前面 base 颗是开局就摆好的（让子、题目的初始局面）。

import { BLACK, SIZE, WHITE, colorOfMove, other, type Color, type Rule } from '../game/rules.ts';
import { decodeGame } from '../game/share-code.ts';
import { FULL_SIZES, PASS, isLegal, newGo, playGo, type GoState } from '../go/rules.ts';
import { gomokuFive, type Ply } from './state.ts';

export interface Line {
  game: 'gomoku' | 'go';
  size: number;
  plies: Ply[];
  /** 开局摆好的子数；从第 base 颗以后才是一手一手下的 */
  base: number;
  black: string | null;
  white: string | null;
  rule: Rule;
  openEnd: number;
  /** 后面有读不出来的：只导入到第几手 */
  cut?: number;
}

/** capture：吃子练习的规则不同；size：棋盘大小不支持；empty：没有一手棋；unknown：不是棋谱 */
export type ImportError = 'capture' | 'size' | 'empty' | 'unknown';

/** 黑白交替、从空盘下起：能用复盘的算法和存档 */
export const isPlain = (l: Pick<Line, 'plies' | 'base'>): boolean => !l.base && l.plies.every((p, k) => p.c === colorOfMove(k));

export function lineOf(game: Line['game'], size: number, moves: readonly number[], extra: Partial<Line> = {}): Line {
  return { game, size, plies: moves.map((i, k) => ({ i, c: colorOfMove(k) })), base: 0, black: null, white: null, rule: 'free', openEnd: 0, ...extra };
}

export function parseGame(text: string, now: { game: Line['game']; size: number }): Line | ImportError {
  const s = text.trim();
  if (!s) return 'unknown';
  const code = /\/g\/([A-Za-z0-9_-]{8,})/.exec(s)?.[1] ?? (/^[A-Za-z0-9_-]{8,}$/.test(s) ? s : null);
  const g = code ? decodeGame(code) : null;
  if (g) {
    if (g.go?.target) return 'capture';
    if (!g.moves.length) return 'empty';
    return lineOf(g.go ? 'go' : 'gomoku', g.go?.size ?? SIZE, g.moves, { black: g.black, white: g.white, rule: g.rule ?? 'free', openEnd: g.openEnd ?? 0 });
  }
  if (/\(\s*;/.test(s)) return parseSgf(s);
  return parseCoords(s, now);
}

/** 文件的字节变成文字：老的中文棋谱常是 GBK 编码 */
export function decodeText(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

// ---------- SGF ----------

type Node = Map<string, string[]>;

/** 只取主线：每个分叉都走第一支 */
function mainLine(s: string): Node[] {
  const out: Node[] = [];
  let k = s.search(/\(\s*;/) + 1;
  let node: Node | null = null;
  let id = '';
  while (k < s.length) {
    const ch = s[k];
    if (ch === ';') {
      out.push((node = new Map()));
      id = '';
      k++;
    } else if (ch === '[') {
      let v = '';
      for (k++; k < s.length && s[k] !== ']'; k++) {
        if (s[k] === '\\') k++;
        v += s[k] ?? '';
      }
      k++;
      if (node && id) node.set(id, [...(node.get(id) ?? []), v]);
    } else if (ch === ')') break; // 第一支走到头了
    else if (/[A-Za-z]/.test(ch)) {
      let w = '';
      for (; k < s.length && /[A-Za-z]/.test(s[k]); k++) w += s[k];
      // 老格式会写成 Black[..]：只认大写字母
      id = w.replace(/[a-z]/g, '');
    } else k++;
  }
  return out;
}

function parseSgf(s: string): Line | ImportError {
  const nodes = mainLine(s);
  const root = nodes[0];
  if (!root) return 'unknown';
  const get = (id: string) => root.get(id)?.[0]?.trim();
  const gm = get('GM');
  const size = Number.parseInt(get('SZ') ?? '19', 10);
  if (gm && gm !== '1' && gm !== '4') return 'unknown';
  // 有些软件存五子棋时不写棋种：15 路的都当五子棋
  const game: Line['game'] = gm === '4' || size === SIZE ? 'gomoku' : 'go';
  if (game === 'gomoku' ? size !== SIZE : !(FULL_SIZES as readonly number[]).includes(size)) return 'size';

  const at = (v: string): number | null => {
    if (game === 'go' && (v === '' || (v === 'tt' && size <= 19))) return PASS;
    const x = v.charCodeAt(0) - 97;
    const y = v.charCodeAt(1) - 97;
    return v.length === 2 && x >= 0 && y >= 0 && x < size && y < size ? y * size + x : null;
  };
  /** 摆子可以写成一块：aa:cc */
  const area = (v: string): (number | null)[] => {
    const [a, b] = v.split(':').map((p) => at(p.trim()));
    if (b === undefined) return [a];
    if (a === null || b === null || a < 0 || b < 0) return [null];
    const out: number[] = [];
    for (let y = Math.floor(a / size); y <= Math.floor(b / size); y++) for (let x = a % size; x <= b % size; x++) out.push(y * size + x);
    return out;
  };

  const put = new Placer(game, size);
  let base = 0;
  let cut = false;
  for (const node of nodes) {
    // 中途拿掉棋子的谱（讲解用）：到这里为止
    if ((node.get('AE') ?? []).flatMap(area).some((i) => i !== null && put.has(i))) cut = true;
    const setup = (['AB', 'AW'] as const).flatMap((id) => (node.get(id) ?? []).flatMap(area).map((i) => ({ i, c: (id === 'AB' ? BLACK : WHITE) as Color })));
    if (!cut && setup.length) {
      cut = !put.setup(setup);
      if (put.plies.length && !put.moved) base = put.plies.length;
    }
    for (const id of ['B', 'W'] as const) {
      const v = node.get(id)?.[0];
      if (v === undefined || cut) continue;
      const i = at(v.trim());
      if (i === null || !put.play(i, id === 'B' ? BLACK : WHITE)) cut = true;
    }
    if (cut || put.over) break;
  }
  if (!put.plies.length) return cut ? 'unknown' : 'empty';
  const line: Line = { game, size, plies: put.plies, base, black: get('PB') || null, white: get('PW') || null, rule: 'free', openEnd: 0 };
  if (cut) line.cut = put.plies.length - base;
  return line;
}

/** 一颗一颗摆上去，不合规则的不收 */
class Placer {
  readonly plies: Ply[] = [];
  moved = false;
  over = false;
  private readonly seen = new Set<number>();
  private st: GoState;

  constructor(
    private readonly game: Line['game'],
    size: number,
  ) {
    this.st = newGo(size);
  }

  has(i: number): boolean {
    return this.game === 'go' ? i >= 0 && this.st.board[i] !== 0 : this.seen.has(i);
  }

  private put(i: number, c: Color, quiet: boolean): boolean {
    if (this.game === 'gomoku') {
      if (this.seen.has(i)) return false;
      this.seen.add(i);
      this.plies.push({ i, c });
      this.over = !!gomokuFive(this.plies);
      return true;
    }
    const s = this.st;
    if (s.toMove !== c) {
      s.toMove = c;
      s.ko = -1;
      s.passes = 0;
    }
    if (i >= 0 && !isLegal(s, i)) return false;
    if (quiet) {
      const u = { ...s, board: s.board.slice() } as GoState;
      const n = u.board.reduce((a, b) => a + (b ? 1 : 0), 0);
      playGo(u, i);
      if (u.board.reduce((a, b) => a + (b ? 1 : 0), 0) !== n + 1) return false;
    }
    playGo(s, i);
    this.plies.push({ i, c });
    return true;
  }

  play(i: number, c: Color): boolean {
    this.moved = true;
    return this.put(i, c, false);
  }

  setup(list: { i: number | null; c: Color }[]): boolean {
    // 一个合法的局面，先摆哪颗都不会吃到子；吃到了就是谱本身不对
    return list.every((p) => p.i !== null && p.i >= 0 && (this.has(p.i) || this.put(p.i, p.c, true)));
  }
}

// ---------- 一串坐标 ----------

function parseCoords(s: string, now: { game: Line['game']; size: number }): Line | ImportError {
  const found = [...s.matchAll(/([A-Ta-t])\s?(\d{1,2})(?!\d)/g)];
  // 剩下的只能是手数、标点和"黑白"：一段普通的话里碰巧有个 A4 不算棋谱
  const rest = s.replace(/([A-Ta-t])\s?(\d{1,2})(?!\d)/g, '').replace(/[\d\s.,;:，。、；：()（）\-–—→>|黑白第手]/g, '');
  if (found.length < 2 || rest.length) return 'unknown';
  // 本站的列字母跳过 I；谱里出现了 I，就是另一种不跳的写法
  const letters = found.some((m) => m[1].toUpperCase() === 'I') ? 'ABCDEFGHIJKLMNOPQRST' : 'ABCDEFGHJKLMNOPQRST';
  const put = new Placer(now.game, now.size);
  let c: Color = BLACK;
  let cut = false;
  for (const m of found) {
    const x = letters.indexOf(m[1].toUpperCase());
    const y = now.size - Number(m[2]);
    if (x < 0 || x >= now.size || y < 0 || y >= now.size || !put.play(y * now.size + x, c)) {
      cut = true;
      break;
    }
    if (put.over) break;
    c = other(c);
  }
  if (!put.plies.length) return 'unknown';
  const line = lineOf(now.game, now.size, put.plies.map((p) => p.i));
  if (cut) line.cut = put.plies.length;
  return line;
}
