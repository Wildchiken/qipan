// 生成"逃子题"（9 路）：你的一块棋被盯上了，不管它对方几手之内就能吃掉；全盘只有一个点能救活它。
// 救法可以是长出去、反吃对方贴着的子、做出足够的气……只要下完以后对方八手之内都吃不掉就算救出来了。
// 被救的一方统一换成黑棋。用法：node scripts/puzzles/gen-go-escape.ts <盘数> <输出.json> [随机种子]
import { writeFileSync } from 'node:fs';
import { mulberry32 } from '../../src/ai/engine.ts';
import { chooseGoMove, type GoLevel } from '../../src/go/ai.ts';
import { allGroups, cloneGo, groupAt, isLegal, newGo, playGo, type GoState } from '../../src/go/rules.ts';
import { captureSteps } from '../../src/go/capture-search.ts';

const GAMES = Number(process.argv[2] ?? 100);
const OUT = process.argv[3] ?? 'escape.json';
const SIZE = 9;
const rng = mulberry32(Number(process.argv[4] ?? 40417));
/** 救出来的标准：对方这么多手之内吃不掉 */
const SAFE = 8;

export interface EscapeRaw {
  id: string;
  kind: 'escape';
  size: number;
  b: number[];
  w: number[];
  /** 要救的那块棋里的一颗子 */
  target: number;
  count: number;
  /** 不救的话，对方几手能吃掉 */
  steps: number;
  /** line[0] 是唯一的救法 */
  line: number[];
  /** 贴着这块棋、看起来能救（它的气）却救不了的点有几个 */
  decoys: number;
}

const seen = new Set<string>();
const found: EscapeRaw[] = [];

/** 轮到 me 走：下 m 之后，对方还能不能在 SAFE 手内吃掉 t 所在的棋 */
function stillDies(s: GoState, t: number, m: number): boolean {
  const u = cloneGo(s);
  playGo(u, m);
  if (!u.board[t]) return true;
  return captureSteps(u, t, SAFE, 80_000) >= 1;
}

for (let g = 0; g < GAMES; g++) {
  const s = newGo(SIZE);
  const used = new Set<string>();
  for (let ply = 0; ply < 60; ply++) {
    let stones = 0;
    for (let i = 0; i < SIZE * SIZE; i++) if (s.board[i]) stones++;
    if (ply >= 6 && stones <= 32) {
      const c = s.toMove;
      for (const grp of allGroups(s.board, SIZE)) {
        if (grp.color !== c || grp.libs.length > 3) continue;
        const t = grp.stones[0];
        const gk = [...grp.stones].sort((x, y) => x - y)[0] + ':' + grp.color + ':' + grp.libs.length;
        if (used.has(gk)) continue;
        // 不管它：对方先走，几手能吃掉
        const pass: GoState = { ...cloneGo(s), toMove: (3 - c) as 1 | 2, ko: -1 };
        const threat = captureSteps(pass, t, 5, 80_000);
        if (threat < 1) continue;
        used.add(gk);
        const saves: number[] = [];
        for (let i = 0; i < SIZE * SIZE && saves.length < 2; i++) {
          if (!isLegal(s, i)) continue;
          if (!stillDies(s, t, i)) saves.push(i);
        }
        if (saves.length !== 1) continue;
        const b: number[] = [];
        const w: number[] = [];
        for (let i = 0; i < SIZE * SIZE; i++) if (s.board[i]) (s.board[i] === c ? b : w).push(i);
        const key = b.join(',') + '|' + w.join(',') + '|' + t;
        if (seen.has(key)) continue;
        seen.add(key);
        const libs = groupAt(s.board, SIZE, t).libs;
        const decoys = libs.filter((l) => l !== saves[0] && isLegal(s, l)).length;
        found.push({ id: '', kind: 'escape', size: SIZE, b, w, target: t, count: grp.stones.length, steps: threat, line: [saves[0]], decoys });
      }
    }
    const lv = ([1, 2, 2, 3] as GoLevel[])[Math.floor(rng() * 4)];
    const m = chooseGoMove(s, 99, lv, rng);
    if (m < 0) break;
    playGo(s, m);
  }
  if (g % 10 === 9) {
    console.error(`${g + 1} 盘，找到 ${found.length} 题`);
    writeFileSync(OUT, JSON.stringify(found));
  }
}
const by: Record<string, number> = {};
for (const p of found) by[`${p.steps}手/${p.count}子`] = (by[`${p.steps}手/${p.count}子`] ?? 0) + 1;
console.error('分布：', by);
writeFileSync(OUT, JSON.stringify(found));
