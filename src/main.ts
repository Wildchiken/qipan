import './styles.css';
import { getLang, onLangChange, t } from './i18n.ts';
import { ROOM_ID_RE } from './shared/protocol.ts';
import { HomeScreen } from './ui/home.ts';
import { AIMode, type ColorChoice } from './modes/ai-mode.ts';
import { LocalMode } from './modes/local-mode.ts';
import { OnlineMode } from './modes/online-mode.ts';
import type { Screen } from './modes/types.ts';
import { h } from './ui/dom.ts';
import { RecordsScreen } from './ui/records.ts';
import { MeScreen } from './ui/me.ts';
import { ReplayMode } from './modes/replay-mode.ts';
import { applyTheme } from './store/settings.ts';

const app = document.getElementById('app')!;
let current: Screen | null = null;

function navigate(path: string): void {
  if (path !== location.pathname + location.search) history.pushState(null, '', path);
  route();
}

function route(): void {
  current?.dispose();
  current = null;
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const room = path.match(/^\/r\/([^/]+)$/);
  if (path === '/') current = new HomeScreen(navigate);
  else if (path === '/ai') current = new AIMode(navigate);
  else if (path === '/local') current = new LocalMode(navigate);
  else if (path === '/records') current = new RecordsScreen(navigate);
  else if (path.startsWith('/records/')) current = new ReplayMode(navigate, decodeURIComponent(path.slice(9)));
  else if (path === '/me') current = new MeScreen(navigate);
  else if (room && ROOM_ID_RE.test(room[1])) {
    const c = new URLSearchParams(location.search).get('c');
    const want: ColorChoice | null = c === 'black' || c === 'white' || c === 'random' ? c : null;
    // 选颜色的参数只用一次，免得把带参数的地址分享出去
    if (location.search) history.replaceState(null, '', `/r/${room[1]}`);
    current = new OnlineMode(navigate, room[1], want);
  } else {
    current = {
      el: h(
        'main',
        { class: 'page notfound' },
        h('p', { class: 'empty-brush', text: t('notFound') }),
        h('button', { class: 'btn line-btn', type: 'button', text: t('home'), on: { click: () => navigate('/') } }),
      ),
      rerender: () => undefined,
      dispose: () => undefined,
    };
  }
  app.replaceChildren(current.el);
  window.scrollTo(0, 0);
}

applyTheme();
document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
onLangChange(() => current?.rerender());
window.addEventListener('popstate', route);
route();
