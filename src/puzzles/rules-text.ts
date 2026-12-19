// 规则说明页的正文（中英）。配图用教程里的局面。

import type { Text } from './lessons.ts';
import type { PuzzleGame } from './data.ts';

export interface RuleSection {
  title: Text;
  body: Text[];
  /** 配图：哪一课的局面 */
  figure?: number;
}

export const RULES: Record<PuzzleGame, { title: Text; intro: Text; sections: RuleSection[] }> = {
  gomoku: {
    title: { zh: '五子棋规则', en: 'Gomoku rules' },
    intro: {
      zh: '五子棋规则很简单：两人轮流下，先把五颗棋子连成一线的赢。下面是本站用的规则，以及几个常用的说法。',
      en: 'Gomoku is simple: take turns, and the first to get five stones in a line wins. Here are the rules used on this site and a few common terms.',
    },
    sections: [
      {
        title: { zh: '棋盘和下法', en: 'Board and moves' },
        body: [
          { zh: '棋盘是 15×15 条线，棋子下在线的交叉点上。黑棋先下，双方轮流，每次一颗。', en: 'The board has 15×15 lines; stones go on the intersections. Black moves first, then the players alternate, one stone at a time.' },
          { zh: '棋子下了就不再移动，也不会被吃掉。', en: 'Stones never move once placed and are never captured.' },
        ],
      },
      {
        title: { zh: '怎么赢', en: 'How to win' },
        body: [
          { zh: '横、竖、斜，任何一个方向先连成五颗的一方获胜。', en: 'The first player to make an unbroken line of five — horizontal, vertical or diagonal — wins.' },
          { zh: '棋盘下满还没有人连成五，算和棋。', en: 'If the board fills up with no five, the game is a draw.' },
        ],
        figure: 0,
      },
      {
        title: { zh: '自由规则', en: 'Free rule' },
        body: [
          { zh: '和电脑下、同屏双人、约朋友下默认用自由规则：没有任何限制，连成五子（或更多）就赢。', en: 'Playing the computer, pass-and-play and friend games use the free rule by default: no restrictions, five or more in a row wins.' },
        ],
      },
      {
        title: { zh: '职业规则（快速匹配）', en: 'Renju rule (quick match)' },
        body: [
          { zh: '先手的黑棋优势很大，所以职业比赛给黑棋加了限制——"禁手"：黑棋不能一手同时做成两个活三（三三）、两个四（四四），也不能连成六颗以上（长连）。棋盘上会用 × 标出禁手点。白棋没有限制。', en: 'Moving first is a big advantage, so in serious play Black has "forbidden moves": no double open-three, no double four, and no line of six or more. Forbidden points are marked with ×. White has no restrictions.' },
          { zh: '开局用 Swap2：一方先摆三颗子（两黑一白），另一方选执黑、执白，或者再摆两颗让对方选。这样谁也占不到开局的便宜。', en: 'The opening uses Swap2: one player places three stones (two black, one white); the other chooses Black, White, or places two more and lets the first player choose. Nobody gets a free advantage.' },
        ],
      },
      {
        title: { zh: '几个常用说法', en: 'Common terms' },
        body: [
          { zh: '活三：三颗连着、两头都空，不挡下一手就是活四。', en: 'Open three: three in a row with both ends open — next move it becomes an open four.' },
          { zh: '冲四：四颗连着、只有一头能成五，对方必须挡。', en: 'Four: four in a row with one way to make five — must be blocked.' },
          { zh: '活四：四颗连着、两头都能成五，挡不住，已经赢了。', en: 'Open four: four in a row that can become five at either end — unstoppable.' },
          { zh: '四三：一手同时做成冲四和活三，是最常见的取胜方法。', en: 'Four-three: one move making a four and an open three at once — the most common winning shape.' },
        ],
        figure: 3,
      },
    ],
  },
  go: {
    title: { zh: '吃子围棋规则', en: 'Capture Go rules' },
    intro: {
      zh: '吃子围棋是学围棋的第一步：规则和围棋一样讲"气"和"提子"，但胜负更简单——先吃够约定数量的子就赢。',
      en: 'Capture Go is the first step into Go: liberties and captures work exactly as in Go, but winning is simpler — first to capture the agreed number of stones wins.',
    },
    sections: [
      {
        title: { zh: '棋盘和下法', en: 'Board and moves' },
        body: [
          { zh: '本站用 7 路或 9 路的小棋盘，棋子下在交叉点上。黑棋先下，双方轮流，每次一颗。', en: 'This site uses small 7×7 or 9×9 boards; stones go on intersections. Black first, then alternate, one stone at a time.' },
        ],
      },
      {
        title: { zh: '气和提子', en: 'Liberties and captures' },
        body: [
          { zh: '一颗子上下左右相邻的空点是它的气。上下左右连在一起的子是一块棋，共用气。', en: 'The empty points directly next to a stone are its liberties. Stones connected up/down/left/right form a group and share liberties.' },
          { zh: '一块棋的气全被对方堵住，就从棋盘上拿掉，这叫提子。', en: 'When a group has no liberties left, it is removed from the board — captured.' },
        ],
        figure: 0,
      },
      {
        title: { zh: '不能下的点', en: 'Illegal moves' },
        body: [
          { zh: '自杀：下进去以后自己一口气都没有，又提不掉对方的子，这种点不能下。', en: 'Suicide: you may not play where your own stone or group would have no liberties, unless the move captures.' },
          { zh: '打劫：刚被提掉一颗子，不能马上下回原处把对方那颗提回来，要先在别处下一手。', en: 'Ko: right after a single stone is captured, you may not immediately recapture at the same spot; play elsewhere first.' },
        ],
      },
      {
        title: { zh: '怎么赢', en: 'How to win' },
        body: [
          { zh: '开局前约定吃几颗子赢（1、3 或 5 颗），谁先吃够谁赢。', en: 'Agree on a target before starting — 1, 3 or 5 stones. The first to capture that many wins.' },
          { zh: '如果轮到的一方已经无处可下，吃得多的一方赢，一样多算和棋。', en: 'If the player to move has no legal move, whoever has captured more wins; equal counts are a draw.' },
        ],
        figure: 3,
      },
      {
        title: { zh: '完整围棋', en: 'Full Go' },
        body: [
          { zh: '学会吃子以后，就可以下完整的围棋：不再比吃子，而是比谁围住的地方大。落子、提子、自杀、打劫的规矩和上面一样。', en: 'Once you can capture, move on to full Go: instead of counting captures, the larger area wins. Placing, capturing, suicide and ko work as above.' },
          { zh: '停一手：觉得没有好棋可下时，可以停一手。双方连着各停一手，对局结束。', en: 'Passing: when there is nothing useful left to play, pass. Two passes in a row end the game.' },
          { zh: '死子：终局时明显活不了的子算死子，先拿掉再数。本站会自动标出，双方可以点着改。', en: 'Dead stones: stones that clearly cannot live are removed before counting. The site marks them for you; tap a group to change it.' },
          { zh: '数子：用中国规则，数自己在棋盘上的子加上围住的空点。黑棋先下占便宜，要贴 7.5 目，多的一方赢。', en: 'Counting: Chinese area scoring — your stones on the board plus the empty points you surround. Black moved first, so White gets 7.5 komi; the larger total wins.' },
        ],
      },
    ],
  },
};
