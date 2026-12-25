// Rapfi（GPL-3.0，https://github.com/dotb1ue/rapfi）：最强的五子棋软件之一，编译成 wasm 在浏览器里跑，只给 AI 分析用。
// 它靠一行行文字说话：摆好局面、问它最好的三手，它一层层往深里算，每算完一层报一次。
// 编译方法见 scripts/rapfi/build.py。只装了自由规则的棋力数据。

import { BLACK, SIZE, other, type Color } from '../../game/rules.ts';
import { gomokuFive, type LabResult, type Pick, type Ply } from '../state.ts';
import create, { type RapfiModule } from './rapfi.mjs';

const CONFIG = `
[general]
default_thread_num = 1
message_mode = "normal"
coord_conversion_mode = "X_flipY"
default_candidate_range = "square3_line4"
default_tt_size_kb = 32768
[model]
binary_file = "base.bin"
[model.evaluator]
type = "mix9svq"
[[model.evaluator.weights]]
weight_file = "free.bin.lz4"
[search]
aspiration_window = true
num_iteration_after_mate = 24
num_iteration_after_singular_root = 24
max_search_depth = 99
`;

/** 分几段想，段与段之间听一下有没有换局面；算过的都记着，后一段接着往深里走 */
export const STEPS = [250, 450, 700, 800, 900];

export interface RapfiFiles {
  wasm: ArrayBuffer;
  base: Uint8Array;
  free: Uint8Array;
}

/** 它给的分换成胜率；算到底的（+M9、-M12）就是必胜、必败 */
export const rateOf = (v: string): number => (v.startsWith('+M') ? 1 : v.startsWith('-M') ? 0 : 1 / (1 + Math.exp(-Number(v) / 200)));

/** 一行"(2) 264 | 13-25 | J8 I8 …"：第几选、分、第一手 */
export function readLine(line: string): { k: number; pick: Pick; depth: number } | null {
  const one = /^MESSAGE Depth (\d+)-\d+ \| Eval ([+-]?M?\d+) \| .*\| ([A-O])(\d+)/.exec(line);
  const m = one ? ['', '1', one[2], one[1], one[3], one[4]] : /^MESSAGE \((\d)\) ([+-]?M?\d+) \| (\d+)-\d+ \| ([A-O])(\d+)/.exec(line);
  if (!m) return null;
  return { k: +m[1] - 1, depth: +m[3], pick: { move: (SIZE - +m[5]) * SIZE + m[4].charCodeAt(0) - 65, rate: rateOf(m[2]) } };
}

export class Rapfi {
  private readonly m: RapfiModule;
  private readonly lines: string[];

  private constructor(m: RapfiModule, lines: string[]) {
    this.m = m;
    this.lines = lines;
  }

  static async load(f: RapfiFiles): Promise<Rapfi> {
    const lines: string[] = [];
    const m = await create({
      // 在 Node 里跑测试时，不要把命令行参数当成它的
      arguments: [],
      wasmBinary: f.wasm,
      preRun: [
        (x) => {
          x.FS.writeFile('/config.toml', CONFIG);
          x.FS.writeFile('/base.bin', f.base);
          x.FS.writeFile('/free.bin.lz4', f.free);
        },
      ],
      onReceiveStdout: (l) => lines.push(l),
      onReceiveStderr: (l) => lines.push(l),
    });
    const r = new Rapfi(m, lines);
    const hi = r.say('YXSHOWINFO', `START ${SIZE}`, 'INFO RULE 0', 'INFO THREAD_NUM 1');
    if (!hi.some((l) => l.trim() === 'OK') || hi.some((l) => l.startsWith('ERROR'))) throw new Error(`rapfi: ${hi.join(' / ')}`);
    return r;
  }

  private say(...cmd: string[]): string[] {
    this.lines.length = 0;
    for (const c of cmd) this.m.sendCommand(c);
    return [...this.lines];
  }

  /** 想 ms 毫秒，返回最好的几手 */
  think(plies: readonly Ply[], c: Color, ms: number): { picks: Pick[]; depth: number } {
    const stones = plies.map((p) => `${p.i % SIZE},${Math.floor(p.i / SIZE)},${p.c === c ? 1 : 2}`);
    // 它默认双方轮流：最后一颗是自己的，就替对方停一手，才轮得到自己
    if (plies.length && plies[plies.length - 1].c === c) stones.push('-1,-1,2');
    // YXBOARD 后面的坐标要在同一条命令里读完：一次送进去
    const out = this.say(`INFO TIMEOUT_TURN ${ms}`, ['YXBOARD', ...stones, 'DONE'].join('\n'), 'YXNBEST 3');
    // 一层报三手，最后一层可能没算完：从最新的往回找，凑齐三个不同的点（太浅的旧结果不要）
    const all = out.map(readLine).filter((r) => r !== null);
    const depth = Math.max(0, ...all.map((r) => r.depth));
    const best = new Map<number, Pick>();
    for (const r of all.reverse()) if (best.size < 3 && r.depth >= depth - 4 && !best.has(r.pick.move)) best.set(r.pick.move, r.pick);
    const list = [...best.values()].sort((x, y) => y.rate - x.rate);
    if (list.length) return { depth, picks: list };
    // 只有一手可下（连五、挡四、开局第一手）：它不打分，直接落子。替它看看落完以后怎么样
    const at = /^(\d+),(\d+)$/.exec(out[out.length - 1]?.trim() ?? '');
    if (!at) return { depth, picks: [] };
    const move = +at[2] * SIZE + +at[1];
    const next = [...plies, { i: move, c }];
    if (gomokuFive(next)) return { depth, picks: [{ move, rate: 1 }] };
    if (next.length >= SIZE * SIZE) return { depth, picks: [{ move, rate: 0.5 }] };
    const back = this.think(next, other(c), ms);
    return { depth: back.depth, picks: [{ move, rate: back.picks.length ? 1 - back.picks[0].rate : 0.5 }] };
  }

  /** 粗看一眼：黑棋胜率 */
  black(plies: readonly Ply[], c: Color, ms: number): number {
    const p = this.think(plies, c, ms).picks[0]?.rate ?? 0.5;
    return c === BLACK ? p : 1 - p;
  }

  /** 边算边报；alive 说不用了就停 */
  async lab(plies: readonly Ply[], c: Color, onUpdate: (r: LabResult) => void, alive: () => Promise<boolean>): Promise<void> {
    let last: LabResult | null = null;
    for (const [k, ms] of STEPS.entries()) {
      const { picks } = this.think(plies, c, ms);
      if (!(await alive())) return;
      if (!picks.length) break;
      const p = picks[0].rate;
      const sure = p === 0 || p === 1;
      last = { black: c === BLACK ? p : 1 - p, picks, done: sure || k === STEPS.length - 1 };
      onUpdate(last);
      if (last.done) return;
    }
    if (!last) throw new Error('rapfi: no move');
    onUpdate({ ...last, done: true });
  }
}
