// 连接的脉搏：手机切网、锁屏、进电梯时，连接常常"假活着"，浏览器很久才发现断了。
// 这里每隔一阵、以及每发一句话之后都问一声；几秒内什么也没听到，就当断了，马上重连并告诉玩家。

import { PING } from '../shared/protocol.ts';

const EVERY = 20_000;
const PATIENCE = 6_000;

export class Pulse {
  private timer = 0;
  private wait = 0;

  constructor(
    private readonly ws: WebSocket,
    private readonly onDead: () => void,
  ) {
    this.timer = window.setInterval(this.check, EVERY);
    addEventListener('offline', this.dead);
    document.addEventListener('visibilitychange', this.seen);
  }

  /** 听到任何回话 */
  heard(): void {
    clearTimeout(this.wait);
    this.wait = 0;
  }

  readonly check = (): void => {
    if (this.wait || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(PING);
    this.wait = window.setTimeout(this.dead, PATIENCE);
  };

  private readonly seen = (): void => {
    if (document.hidden) return;
    // 页面在后台时计时器可能攒着没走：回来重新问，不拿旧账判断
    this.heard();
    this.check();
  };

  private readonly dead = (): void => {
    this.stop();
    this.onDead();
  };

  stop(): void {
    clearInterval(this.timer);
    this.heard();
    removeEventListener('offline', this.dead);
    document.removeEventListener('visibilitychange', this.seen);
  }
}
