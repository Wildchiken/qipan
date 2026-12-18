// 在后台线程里算棋，界面不会卡。

import { Engine } from './engine.ts';
import { HINT_LEVEL, levelConfig } from './levels.ts';
import { SIZE, colorOfMove } from '../game/rules.ts';

export interface AIRequest {
  id: number;
  moves: number[];
  level: number;
  hint?: boolean;
}

export interface AIResponse {
  id: number;
  move: number;
  ms: number;
  cancelled?: boolean;
}

const engine = new Engine(SIZE);
const scope = self as unknown as Worker;

scope.onmessage = (ev: MessageEvent<AIRequest>) => {
  const { id, moves, level, hint } = ev.data;
  const t0 = performance.now();
  engine.setPosition(moves);
  const cfg = hint ? HINT_LEVEL : levelConfig(level);
  const move = engine.choose(colorOfMove(moves.length), cfg);
  const reply: AIResponse = { id, move, ms: performance.now() - t0 };
  scope.postMessage(reply);
};
