import { describe, expect, it } from 'vitest';
import {
  shapeOfPattern,
  S_FIVE,
  S_FOUR,
  S_NONE,
  S_ONE,
  S_OPEN_FOUR,
  S_OPEN_THREE,
  S_OPEN_TWO,
  S_THREE,
} from '../src/ai/shapes.ts';

// 9 格窗口，? 是中心（要下的点），X 己方，_ 空，O 对方或棋盘边
describe('棋型表', () => {
  it.each([
    ['XXXX?____', S_FIVE, '四子加中心成五'],
    ['XXXX?X___', S_FIVE, '长连也算五（自由规则）'],
    ['_XXX?____', S_OPEN_FOUR, '两头空的四'],
    ['OXXX?____', S_FOUR, '一头被挡的四'],
    ['__XX?_X__', S_FOUR, '跳四（中间有空）'],
    ['XX_X?_XX_', S_OPEN_FOUR, '一条线上两个空都能成五，等于双四'],
    ['_X_X?_X__', S_OPEN_THREE, '跳着的子，补一手能成活四'],
    ['___X?X___', S_OPEN_THREE, '连活三'],
    ['___X?_X__', S_OPEN_THREE, '跳活三'],
    ['O__X?X_O_', S_OPEN_THREE, '一侧有两格空也能成活四'],
    ['OO_X?X_OO', S_THREE, '两侧只剩一格，最多成冲四'],
    ['OXX_?____', S_THREE, '被挡的跳三'],
    ['___X?____', S_OPEN_TWO, '活二'],
    ['____?____', S_ONE, '单子'],
    ['OOOO?OOOO', S_NONE, '两边都被堵死'],
    ['XXX_?O___', S_FOUR, '跳四，左侧连三'],
  ])('%s → %s（%s）', (pattern, expected) => {
    expect(shapeOfPattern(pattern)).toBe(expected);
  });

  it('被挡到不足五格的线没有价值', () => {
    expect(shapeOfPattern('OOOX?XOOO')).toBe(S_NONE);
  });
});
