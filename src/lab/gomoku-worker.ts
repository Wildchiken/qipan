// AI 分析 · 五子棋的后台线程。换了局面，页面直接结束这个线程、另开一个。

import type { Color } from '../game/rules.ts';
import { analyzeLab } from './gomoku.ts';
import type { LabResult, Ply } from './state.ts';

const scope = self as unknown as Worker;

scope.onmessage = (ev: MessageEvent<{ plies: Ply[]; c: Color }>) => {
  analyzeLab(ev.data.plies, ev.data.c, (r: LabResult) => scope.postMessage(r));
};
