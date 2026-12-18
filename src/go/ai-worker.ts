// 吃子围棋的电脑在后台线程里算，界面不卡。

import { chooseGoMove, type GoLevel } from './ai.ts';
import { replayGo } from './rules.ts';

export interface GoAIRequest {
  id: number;
  moves: number[];
  size: number;
  target: number;
  level: GoLevel;
}

export interface GoAIResponse {
  id: number;
  move: number;
  cancelled?: boolean;
}

const scope = self as unknown as Worker;

scope.onmessage = (ev: MessageEvent<GoAIRequest>) => {
  const { id, moves, size, target, level } = ev.data;
  let move = -1;
  try {
    move = chooseGoMove(replayGo(moves, size), target, level);
  } catch {
    move = -1;
  }
  const reply: GoAIResponse = { id, move };
  scope.postMessage(reply);
};
