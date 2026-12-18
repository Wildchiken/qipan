// 复盘分析的后台线程：一手一手算，算完一手就发回去，界面上的曲线会慢慢长出来。

import { analyzeGame, type MoveNote } from './analysis.ts';

export interface AnalysisRequest {
  moves: number[];
}

export type AnalysisMessage =
  | { type: 'note'; note: MoveNote; start: number }
  | { type: 'done' };

const scope = self as unknown as Worker;

scope.onmessage = (ev: MessageEvent<AnalysisRequest>) => {
  analyzeGame(ev.data.moves, (note, start) => {
    const msg: AnalysisMessage = { type: 'note', note, start };
    scope.postMessage(msg);
  });
  const done: AnalysisMessage = { type: 'done' };
  scope.postMessage(done);
};
