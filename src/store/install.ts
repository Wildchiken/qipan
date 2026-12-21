// 安装到桌面：安卓和电脑上的 Chrome、Edge 会给一个安装提示，先收着，用户点了再弹；iPhone 只能自己从分享菜单里加。

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

let saved: InstallPrompt | null = null;
let changed: () => void = () => undefined;

export function watchInstall(): void {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    saved = e as InstallPrompt;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    saved = null;
    changed();
  });
}

/** 能不能装、怎么装：prompt 点一下就装；ios 要自己从分享菜单加；null 已经装了或者浏览器不支持 */
export function installWay(): 'prompt' | 'ios' | null {
  if (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone) return null;
  if (saved) return 'prompt';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return ios ? 'ios' : null;
}

export function install(): void {
  const p = saved;
  saved = null;
  void p?.prompt().catch(() => undefined);
  changed();
}

/** 只有一个页面会看它（"我的"） */
export function onInstallChange(f: () => void): () => void {
  changed = f;
  return () => {
    if (changed === f) changed = () => undefined;
  };
}
