// 座位和棋子颜色的换算：服务器和网页共用。

import { BLACK, WHITE, type Color } from '../game/rules.ts';
import type { Seat } from './protocol.ts';

export const seatColor = (seat: Seat): Color => (seat === 'black' ? BLACK : WHITE);
export const otherSeat = (seat: Seat): Seat => (seat === 'black' ? 'white' : 'black');
