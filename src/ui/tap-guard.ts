// 按钮按下去、还没抬手，这块界面正好重画（对手落子、倒计时走一秒、提示消失），
// 按下的那个按钮就不在页面上了，浏览器不会给出点击，像是"点了没反应"。
// 这里记住按下的是哪个按钮；抬手时如果它已经被换掉，浏览器又没有自己给出点击，
// 就替人点同一位置上的同一个新按钮。（有的浏览器触屏时会自己点到新按钮上，不能点两次。）

/** 抬手后等浏览器自己的点击，最多等这么久 */
const WAIT_MS = 60;

const nameOf = (b: Element): string => (b as HTMLElement).dataset.action ?? b.textContent ?? '';

export function guardTaps(): void {
  let down: HTMLButtonElement | null = null;
  let name = '';
  let id = -1;
  let rescue = 0;
  document.addEventListener('click', () => clearTimeout(rescue), true);
  document.addEventListener(
    'pointerdown',
    (e) => {
      down = e.button === 0 && e.target instanceof Element ? e.target.closest('button') : null;
      if (!down) return;
      name = nameOf(down);
      id = e.pointerId;
    },
    true,
  );
  document.addEventListener(
    'pointerup',
    (e) => {
      const was = down;
      if (e.pointerId !== id) return;
      down = null;
      if (!was || was.isConnected) return;
      const { clientX: x, clientY: y } = e;
      clearTimeout(rescue);
      rescue = window.setTimeout(() => {
        const now = document.elementFromPoint(x, y)?.closest('button');
        if (now && !now.disabled && nameOf(now) === name) now.click();
      }, WAIT_MS);
    },
    true,
  );
  document.addEventListener('pointercancel', () => (down = null), true);
}
