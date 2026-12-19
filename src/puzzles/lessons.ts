// 新手教程：五子棋、吃子围棋各五课。每课一段说明，加一个动手的局面。
// 局面都用测试验证过（tests/lessons.test.ts）：答案唯一，或者列出的点都对。
// 坐标写法和棋谱一致：列字母跳过 I，行从下往上数。

import type { PuzzleGame } from './data.ts';

export interface Text {
  zh: string;
  en: string;
}

export interface Lesson {
  kicker: Text;
  title: Text;
  body: Text;
  /** "你来试试"下面那句 */
  task: Text;
  /** 做对以后的说明 */
  done: Text;
  size: number;
  b: string[];
  w: string[];
  /**
   * point：点对一个点就算过（accept 里任意一个）；做对后白棋可以应一手 reply 给你看
   * puzzle：一道小题，按题目页的规则走（五子棋连续冲四 / 吃掉 target 那块棋），steps 手之内
   */
  mode: 'point' | 'puzzle';
  accept?: string[];
  reply?: string;
  steps?: number;
  target?: string;
  /** 局面上先圈出来的点（虚线圈） */
  ring?: string[];
}

const LETTERS = 'ABCDEFGHJKLMNOPQRST';

/** "H8" → 下标 */
export function at(name: string, size: number): number {
  const x = LETTERS.indexOf(name[0].toUpperCase());
  const row = Number(name.slice(1));
  return (size - row) * size + x;
}

export const LESSONS: Record<PuzzleGame, Lesson[]> = {
  gomoku: [
    {
      kicker: { zh: '第一课 · 五连', en: 'Lesson 1 · Five in a row' },
      title: { zh: '先连成五子的赢', en: 'First to five wins' },
      body: {
        zh: '黑白轮流落子，黑棋先下。横、竖、斜，任何一个方向先连成五颗的一方获胜。',
        en: 'Black and White take turns, Black first. Whoever first gets five stones in a row — across, down or diagonally — wins.',
      },
      task: { zh: '黑棋已经连了四颗，再下一手连成五子。', en: 'Black already has four in a row. Play the fifth.' },
      done: { zh: '五子连珠，赢了。', en: 'Five in a row — you win.' },
      size: 15,
      b: ['F8', 'G8', 'H8', 'J8', 'G9', 'H7'],
      w: ['E8', 'H9', 'G7', 'J9', 'F9'],
      mode: 'point',
      accept: ['K8'],
    },
    {
      kicker: { zh: '第二课 · 活四', en: 'Lesson 2 · Open four' },
      title: { zh: '两头都空，挡不住', en: 'Open at both ends' },
      body: {
        zh: '四颗连在一起、两头都是空的，叫"活四"。对方一次只能挡一头，另一头下一手就成五。',
        en: 'Four in a row with both ends empty is an "open four". The opponent can block only one end; you complete five at the other.',
      },
      task: { zh: '把这三颗黑子变成活四。', en: 'Turn these three black stones into an open four.' },
      done: { zh: '白棋挡了一头，另一头照样成五。', en: 'White blocks one end — the other end still makes five.' },
      size: 15,
      b: ['G8', 'H8', 'J8', 'H7'],
      w: ['G9', 'J7', 'H9'],
      mode: 'point',
      accept: ['F8', 'K8'],
    },
    {
      kicker: { zh: '第三课 · 防守', en: 'Lesson 3 · Defend' },
      title: { zh: '对方的活三要挡', en: 'Block the open three' },
      body: {
        zh: '三颗连着、两头都空是"活三"。不管它，对方下一手就变成活四，再也挡不住。看到对方的活三，先挡住一头。',
        en: 'Three in a row with open ends is an "open three". Ignore it and it becomes an open four next move. Block one end first.',
      },
      task: { zh: '白棋有一个活三，挡住它。', en: 'White has an open three. Block it.' },
      done: { zh: '挡住了。挡在紧挨着的一头最稳。', en: 'Blocked. Right next to the three is the safest spot.' },
      size: 15,
      b: ['H8', 'G7', 'J7'],
      w: ['G9', 'H9', 'J9', 'H10'],
      mode: 'point',
      accept: ['F9', 'K9'],
    },
    {
      kicker: { zh: '第四课 · 四三', en: 'Lesson 4 · Four-three' },
      title: { zh: '一手棋，两个威胁', en: 'One move, two threats' },
      body: {
        zh: '一手同时做成"冲四"和"活三"。对方只能先挡冲四，活三就变成活四。这是五子棋里最常见的取胜方法。',
        en: 'One move that makes a four and an open three at once. The opponent must block the four, and the three becomes an open four. The most common way to win.',
      },
      task: { zh: '虚线圈那一点，横着是冲四，竖着是活三。点它，三步之内赢下来。', en: 'The circled point makes a four across and an open three down. Play it and win within three moves.' },
      done: { zh: '白棋挡了冲四，竖线成了活四，挡不住了。', en: 'White blocked the four, the column became an open four — unstoppable.' },
      size: 15,
      b: ['H8', 'J8', 'K8', 'L10', 'L11'],
      w: ['G8', 'H9', 'K10', 'M12'],
      mode: 'puzzle',
      steps: 3,
      ring: ['L8'],
    },
    {
      kicker: { zh: '第五课 · 连续冲四', en: 'Lesson 5 · Chain of fours' },
      title: { zh: '步步冲四，逼到成五', en: 'Four after four' },
      body: {
        zh: '每一手都冲四，对方只能跟着挡；挡完了你再冲四……最后连成五。这叫"连续冲四"，题目页的每日一题就是这种题。',
        en: 'Make a four with every move; the opponent can only block. Keep going until you make five. The daily puzzles are exactly this.',
      },
      task: { zh: '黑先，用连续冲四赢下来。', en: 'Black to play. Win with a chain of fours.' },
      done: { zh: '学会了。去题目页每天做一道吧。', en: 'Got it. Try the daily puzzle every day.' },
      size: 15,
      b: ['K8', 'J9', 'K6', 'J6', 'L7'],
      w: ['J8', 'J7', 'H10', 'H7', 'K7', 'H9'],
      mode: 'puzzle',
      steps: 3,
    },
  ],
  go: [
    {
      kicker: { zh: '第一课 · 气', en: 'Lesson 1 · Liberties' },
      title: { zh: '堵住所有的气就提掉', en: 'No liberties, off the board' },
      body: {
        zh: '棋子上下左右相邻的空点，是它的"气"。对方把一颗子的气全部堵住，就把它从棋盘上拿掉，叫"提子"。',
        en: 'The empty points right next to a stone (up, down, left, right) are its "liberties". Fill all of them and the stone is captured and removed.',
      },
      task: { zh: '标红的白子只剩一口气了，下在那里把它提掉。', en: 'The marked white stone has one liberty left. Play there to capture it.' },
      done: { zh: '提掉了。吃子棋里先吃够约定子数的一方赢。', en: 'Captured. In capture Go, the first to capture the agreed number wins.' },
      size: 9,
      b: ['D5', 'F5', 'E6'],
      w: ['E5'],
      mode: 'puzzle',
      steps: 1,
      target: 'E5',
    },
    {
      kicker: { zh: '第二课 · 一块棋', en: 'Lesson 2 · Groups' },
      title: { zh: '连在一起，共用气', en: 'Connected stones share liberties' },
      body: {
        zh: '上下左右连在一起的子是一块棋，它们的气算在一起。要提掉一块棋，得把整块的气都堵上。',
        en: 'Stones connected up, down, left or right form a group and share their liberties. To capture a group, fill every liberty of the whole group.',
      },
      task: { zh: '这两颗白子只剩一口气，一起提掉。', en: 'These two white stones have one liberty left. Capture both.' },
      done: { zh: '一次提掉两颗。', en: 'Two stones in one move.' },
      size: 9,
      b: ['C5', 'F5', 'D6', 'E6', 'D4'],
      w: ['D5', 'E5'],
      mode: 'puzzle',
      steps: 1,
      target: 'D5',
    },
    {
      kicker: { zh: '第三课 · 打吃', en: 'Lesson 3 · Atari' },
      title: { zh: '往边上赶', en: 'Chase it to the edge' },
      body: {
        zh: '把对方的气紧到只剩一口，叫"打吃"。打吃要选方向：把它往棋盘边上赶，边上没有气，它就跑不掉。',
        en: 'Reducing a group to one liberty is "atari". Pick the direction: drive it towards the edge, where there are no liberties to run to.',
      },
      task: { zh: '白子有两口气。从哪边打吃，它才逃不掉？三手之内吃掉它。', en: 'The white stone has two liberties. Atari from which side so it cannot escape? Capture it within three moves.' },
      done: { zh: '往边上赶，越跑气越少。', en: 'Driven to the edge, it only loses liberties.' },
      size: 9,
      b: ['D2', 'F2'],
      w: ['E2'],
      mode: 'puzzle',
      steps: 3,
      target: 'E2',
    },
    {
      kicker: { zh: '第四课 · 征子', en: 'Lesson 4 · Ladder' },
      title: { zh: '一路叫吃，追到边上', en: 'Atari all the way to the edge' },
      body: {
        zh: '一直打吃，对方每逃一步都还是只剩一口气，像爬楼梯一样斜着跑到边上被吃掉，叫"征子"。注意每次都从同一边打吃。',
        en: 'Keep giving atari so that every escape still leaves one liberty. The stones zigzag to the edge like a staircase and get captured — a "ladder".',
      },
      task: { zh: '黑先，用征子吃掉白子。', en: 'Black to play. Capture the white stone with a ladder.' },
      done: { zh: '一路追到边上，吃掉了。', en: 'Chased all the way to the edge and captured.' },
      size: 9,
      b: ['C5', 'D6', 'E4'],
      w: ['D5'],
      mode: 'puzzle',
      steps: 7,
      target: 'D5',
    },
    {
      kicker: { zh: '第五课 · 枷', en: 'Lesson 5 · Net' },
      title: { zh: '不打吃，先关住', en: 'Close the net, no atari' },
      body: {
        zh: '有时直接打吃会让对方逃掉。换个思路：在外面隔一格下一手，把它的去路封死，它往哪边跑都跑不出去，叫"枷"。',
        en: 'Sometimes atari just lets the stone run. Instead, play one point away and seal its escape routes — a "net". Wherever it runs, it is caught.',
      },
      task: { zh: '直接打吃会被逃掉。找到关住它的那一手。', en: 'Atari lets it escape. Find the move that nets it.' },
      done: { zh: '关住了，怎么跑都是死。', en: 'Netted — no way out.' },
      size: 9,
      b: ['C5', 'D6', 'F5', 'C3'],
      w: ['D5'],
      mode: 'puzzle',
      steps: 4,
      target: 'D5',
    },
  ],
};
