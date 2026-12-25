// AI 分析 · 五子棋的后台线程。换了局面，页面直接结束这个线程、另开一个。

import { BLACK, type Color, type Rule } from '../game/rules.ts';
import { analyzeLab } from './gomoku.ts';
import { gomokuFive, nextColor, type LabResult, type Ply } from './state.ts';

const scope = self as unknown as Worker;

/** 整盘曲线：不是黑白交替的盘面（开局摆了子的谱）用不了复盘的算法，一个局面一个局面粗看 */
const curve = (plies: Ply[], base: number, rule?: Rule) => {
  for (let k = base; k <= plies.length; k++) {
    const at = plies.slice(0, k);
    const five = gomokuFive(at);
    const black = five ? (five.c === BLACK ? 1 : 0) : analyzeLab(at, plies[k]?.c ?? nextColor(at, 'turn'), () => {}, { timeMs: 90, maxDepth: 6, rule }).black;
    scope.postMessage({ k, black });
  }
};

scope.onmessage = (ev: MessageEvent<({ plies: Ply[]; c: Color } | { curve: Ply[]; base: number }) & { rule?: Rule }>) => {
  if ('curve' in ev.data) return curve(ev.data.curve, ev.data.base, ev.data.rule);
  analyzeLab(ev.data.plies, ev.data.c, (r: LabResult) => scope.postMessage(r), { rule: ev.data.rule });
};
