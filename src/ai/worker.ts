// 在后台线程里算棋，界面不会卡。

import { Engine } from './engine.ts';
import { HINT_LEVEL, levelConfig } from './levels.ts';
import { SIZE, colorOfMove, type Rule } from '../game/rules.ts';

export interface AIRequest {
  id: number;
  moves: number[];
  level: number;
  rule?: Rule;
  hint?: boolean;
}

const engine = new Engine(SIZE);
const scope = self as unknown as Worker;

scope.onmessage = (ev: MessageEvent<AIRequest>) => {
  const { id, moves, level, rule, hint } = ev.data;
  engine.setPosition(moves, rule);
  const cfg = hint ? HINT_LEVEL : levelConfig(level);
  const move = engine.choose(colorOfMove(moves.length), cfg);
  scope.postMessage({ id, move });
};
