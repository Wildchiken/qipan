// 棋型表：看一个点在某个方向上、左右各 4 格的局面，判断"在这里落子"能形成什么棋型。
// 左右 8 格每格三种状态（空 / 己方 / 被挡），共 3^8 = 6561 种，启动时一次算好，之后查表。
//
// 判定是递归定义的，所以能正确处理跳三、跳四这类带空隙的棋型：
//   五   ：经过中心的连子 ≥ 5（自由规则，长连也算）
//   活四 ：再下一子能成五的点 ≥ 2 个
//   冲四 ：这样的点只有 1 个
//   活三 ：再下一子能形成活四
//   眠三 ：再下一子最多形成冲四
//   活二 / 眠二 / 一：同理往下推

export const S_NONE = 0;
export const S_ONE = 1;
export const S_TWO = 2;
export const S_OPEN_TWO = 3;
export const S_THREE = 4;
export const S_OPEN_THREE = 5;
export const S_FOUR = 6;
export const S_OPEN_FOUR = 7;
export const S_FIVE = 8;

const EMPTY = 0;
const OWN = 1;

/** 窗口 w[0..8]，w[4] 是中心（视为己方）。编码只用两侧 8 格，w[0] 是最低位。 */
export function encodeWindow(w: readonly number[]): number {
  let code = 0;
  let m = 1;
  for (let i = 0; i < 9; i++) {
    if (i === 4) continue;
    code += w[i] * m;
    m *= 3;
  }
  return code;
}

function runThroughCenter(w: number[]): number {
  let n = 1;
  for (let i = 3; i >= 0 && w[i] === OWN; i--) n++;
  for (let i = 5; i <= 8 && w[i] === OWN; i++) n++;
  return n;
}

const memo = new Int8Array(6561).fill(-1);

function classify(w: number[]): number {
  const code = encodeWindow(w);
  const cached = memo[code];
  if (cached >= 0) return cached;

  let res: number;
  if (runThroughCenter(w) >= 5) {
    res = S_FIVE;
  } else {
    let fivePoints = 0;
    for (let i = 0; i < 9; i++) {
      if (w[i] !== EMPTY) continue;
      w[i] = OWN;
      if (runThroughCenter(w) >= 5) fivePoints++;
      w[i] = EMPTY;
    }
    if (fivePoints >= 2) res = S_OPEN_FOUR;
    else if (fivePoints === 1) res = S_FOUR;
    else {
      let openFour = false;
      let four = false;
      let openThree = false;
      let three = false;
      let two = false;
      for (let i = 0; i < 9; i++) {
        if (w[i] !== EMPTY) continue;
        w[i] = OWN;
        const s = classify(w);
        w[i] = EMPTY;
        if (s === S_OPEN_FOUR) openFour = true;
        else if (s === S_FOUR) four = true;
        else if (s === S_OPEN_THREE) openThree = true;
        else if (s === S_THREE) three = true;
        else if (s === S_OPEN_TWO || s === S_TWO) two = true;
      }
      res = openFour
        ? S_OPEN_THREE
        : four
          ? S_THREE
          : openThree
            ? S_OPEN_TWO
            : three
              ? S_TWO
              : two
                ? S_ONE
                : S_NONE;
    }
  }
  memo[code] = res;
  return res;
}

/** SHAPE[code] = 棋型 */
export const SHAPE: Uint8Array = (() => {
  const table = new Uint8Array(6561);
  const w = [0, 0, 0, 0, OWN, 0, 0, 0, 0];
  for (let code = 0; code < 6561; code++) {
    let c = code;
    for (let i = 0; i < 9; i++) {
      if (i === 4) continue;
      w[i] = c % 3;
      c = Math.floor(c / 3);
    }
    table[code] = classify(w);
  }
  return table;
})();

// ---------- 职业规则的黑棋 ----------
// 只认正好五子，所以要看到左右各 5 格（第 5 格决定会不会变成长连）。3^10 = 59049 种，第一次用到时才算。

/** 这个方向上就是禁手：长连，或者同一条线上的两个四 */
export const S_BAN = 9;

let exactTable: Uint8Array | null = null;

export function exactShapes(): Uint8Array {
  if (exactTable) return exactTable;
  const SPAN = 11;
  const MID = 5;
  const UNSEEN = 255;
  const table = new Uint8Array(3 ** 10).fill(UNSEEN);
  const run = (w: number[]): number => {
    let n = 1;
    for (let i = MID - 1; i >= 0 && w[i] === OWN; i--) n++;
    for (let i = MID + 1; i < SPAN && w[i] === OWN; i++) n++;
    return n;
  };
  const look = (w: number[]): number => {
    let code = 0;
    for (let i = SPAN - 1; i >= 0; i--) if (i !== MID) code = code * 3 + w[i];
    if (table[code] !== UNSEEN) return table[code];
    let res: number;
    const n = run(w);
    if (n === 5) res = S_FIVE;
    else if (n > 5) res = S_BAN;
    else {
      const at: number[] = [];
      for (let i = 0; i < SPAN; i++) {
        if (w[i] !== EMPTY) continue;
        w[i] = OWN;
        if (run(w) === 5) at.push(i);
        w[i] = EMPTY;
      }
      if (at.length === 1) res = S_FOUR;
      else if (at.length) res = at.length === 2 && at[1] - at[0] === 5 ? S_OPEN_FOUR : S_BAN;
      else {
        const seen = new Set<number>();
        for (let i = 0; i < SPAN; i++) {
          if (w[i] !== EMPTY) continue;
          w[i] = OWN;
          seen.add(look(w));
          w[i] = EMPTY;
        }
        res = seen.has(S_OPEN_FOUR)
          ? S_OPEN_THREE
          : seen.has(S_FOUR)
            ? S_THREE
            : seen.has(S_OPEN_THREE)
              ? S_OPEN_TWO
              : seen.has(S_THREE)
                ? S_TWO
                : seen.has(S_OPEN_TWO) || seen.has(S_TWO)
                  ? S_ONE
                  : S_NONE;
      }
    }
    table[code] = res;
    return res;
  };
  for (let code = 0; code < table.length; code++) {
    const w = new Array<number>(SPAN).fill(OWN);
    let c = code;
    for (let i = 0; i < SPAN; i++) {
      if (i === MID) continue;
      w[i] = c % 3;
      c = Math.floor(c / 3);
    }
    look(w);
  }
  return (exactTable = table);
}

/** 测试和调试用：用字符串描述窗口，例如 "__XX?X___"，? 是中心，X 己方，_ 空，O 被挡 */
export function shapeOfPattern(pattern: string): number {
  if (pattern.length !== 9 || pattern[4] !== '?') throw new Error('窗口必须是 9 格且中心为 ?');
  const w = [...pattern].map((ch, i) => (i === 4 ? OWN : ch === 'X' ? OWN : ch === '_' ? EMPTY : 2));
  return SHAPE[encodeWindow(w)];
}
