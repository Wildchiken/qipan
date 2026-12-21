// 首页每种玩法左边的一小角棋盘：用真棋盘的底色、投影和真棋子（.st.b / .st.w，和对局里同一套画法），
// 再用朱砂画一笔说明是哪种玩法——
//   和电脑下：空点上一圈朱砂虚线，电脑要下的下一手
//   快速匹配：对方棋子外一道朱砂弧，读秒
//   约朋友下：两颗子之间一根朱砂细线，牵线
//   同屏双人：一上一下两颗子，中间一道朱砂虚线，一块屏两个人
//   AI 分析：两颗子，空点上一大两小三个朱砂圈，电脑给出的几手
//   完整围棋：更密的棋盘、几颗子，最后一手点朱砂
// 坐标用 60×60 的格子；3 路时交叉点在 12/30/48（边上的子不贴边），5 路时在 6/18/30/42/54。

import { h } from './dom.ts';

export type ModeArtKind = 'ai' | 'match' | 'friend' | 'local' | 'full' | 'lab';

const NS = 'http://www.w3.org/2000/svg';

function svg(body: string, cls: string): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 60 60');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  // 内容都是本文件里的固定字符串，不含外部输入
  s.innerHTML = body;
  return s;
}

function grid(pts: number[]): string {
  return pts.map((p) => `M${p} 0V60M0 ${p}H60`).join('');
}

/** you：你执的颜色（和电脑下按设置画；随机先后按黑子画） */
export function modeArt(kind: ModeArtKind, you: 'b' | 'w' = 'b'): HTMLElement {
  const five = kind === 'full';
  const pts = five ? [6, 18, 30, 42, 54] : [12, 30, 48];
  const them = you === 'b' ? 'w' : 'b';
  let stones: [string, number, number][] = [];
  let under = '';
  let over = '';
  switch (kind) {
    case 'ai':
      stones = [[you, 12, 48], [them, 30, 30]];
      over = '<circle cx="48" cy="12" r="7.5" stroke-dasharray="2.6 2.4"/>';
      break;
    case 'match':
      stones = [[you, 12, 30], [them, 48, 30]];
      // 四分之三圈，从正上方顺时针走
      over = '<circle cx="48" cy="30" r="11.5" stroke-dasharray="54.2 100" transform="rotate(-90 48 30)"/>';
      break;
    case 'friend':
      stones = [[you, 12, 48], [them, 48, 12]];
      under = '<path d="M12 48 48 12"/>';
      break;
    case 'local':
      stones = [['w', 30, 12], ['b', 30, 48]];
      under = '<path d="M0 30H60" stroke-dasharray="3 3"/>';
      break;
    case 'lab':
      stones = [['b', 30, 30], ['w', 12, 12]];
      over = '<circle cx="48" cy="12" r="8.5"/><circle cx="48" cy="12" r="2" fill="currentColor" stroke="none"/><circle cx="48" cy="48" r="5.5" opacity=".7"/><circle cx="12" cy="48" r="3.5" opacity=".5"/>';
      break;
    case 'full':
      stones = [['b', 18, 18], ['w', 30, 18], ['b', 30, 30], ['w', 42, 30], ['b', 18, 42], ['w', 42, 42]];
      over = '<circle cx="18" cy="42" r="2" fill="currentColor" stroke="none"/>';
      break;
  }
  const el = h(
    'span',
    { class: five ? 'mode-art n5' : 'mode-art', 'aria-hidden': 'true' },
    svg(`<path class="ma-grid" d="${grid(pts)}"/>${under ? `<g class="ma-ink">${under}</g>` : ''}`, 'ma-under'),
  );
  for (const [c, x, y] of stones) {
    const s = h('span', { class: `st ${c}` });
    s.style.left = `${(x / 60) * 100}%`;
    s.style.top = `${(y / 60) * 100}%`;
    el.append(s);
  }
  if (over) el.append(svg(`<g class="ma-ink">${over}</g>`, 'ma-over'));
  return el;
}
