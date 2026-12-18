import './styles.css';
import { getLang, onLangChange, t } from './i18n.ts';
import { ROOM_ID_RE, isTimeControl } from './shared/protocol.ts';
import { MatchScreen, parseMatchTc } from './ui/match.ts';
import { HomeScreen, lastGame } from './ui/home.ts';
import { GoHome } from './go/go-home.ts';
import { GoMode } from './go/go-mode.ts';
import { isGoSize, isGoTarget } from './go/rules.ts';
import { AIMode, type ColorChoice } from './modes/ai-mode.ts';
import { LocalMode } from './modes/local-mode.ts';
import { OnlineMode } from './modes/online-mode.ts';
import type { Screen } from './modes/types.ts';
import { h } from './ui/dom.ts';
import { RecordsScreen } from './ui/records.ts';
import { MeScreen } from './ui/me.ts';
import { ReplayMode } from './modes/replay-mode.ts';
import { applyTheme } from './store/settings.ts';
import { SharedMode } from './modes/shared-mode.ts';
import { AnalysisScreen } from './ui/analysis.ts';
import { decodeGame } from './game/share-code.ts';
import { getRecord } from './store/records.ts';
import { sourceFromRecord, sourceFromShared } from './modes/game-source.ts';

const app = document.getElementById('app')!;
let current: Screen | null = null;

function navigate(path: string): void {
  if (path !== location.pathname + location.search) history.pushState(null, '', path);
  route();
}

function route(): void {
  current?.dispose();
  current = null;
  let path = location.pathname.replace(/\/+$/, '') || '/';
  // 首页记住上次选的棋种
  if (path === '/' && !location.search && lastGame() === 'go') {
    history.replaceState(null, '', '/go');
    path = '/go';
  }
  const room = path.match(/^\/r\/([^/]+)$/);
  const recAnalysis = path.match(/^\/records\/([^/]+)\/analysis$/);
  const shared = path.match(/^\/g\/([A-Za-z0-9_-]+)(\/analysis)?$/);
  if (path === '/') current = new HomeScreen(navigate);
  else if (path === '/go') current = new GoHome(navigate);
  else if (path === '/go/ai') current = new GoMode(navigate, 'ai');
  else if (path === '/go/local') current = new GoMode(navigate, 'local');
  else if (path === '/ai') current = new AIMode(navigate);
  else if (path === '/local') current = new LocalMode(navigate);
  else if (path === '/records') current = new RecordsScreen(navigate);
  else if (recAnalysis) {
    const rec = getRecord(decodeURIComponent(recAnalysis[1]));
    // 吃子围棋没有复盘分析，打开棋谱回放
    current = rec && rec.game !== 'go' ? new AnalysisScreen(navigate, sourceFromRecord(rec)) : new ReplayMode(navigate, decodeURIComponent(recAnalysis[1]));
  } else if (path.startsWith('/records/')) current = new ReplayMode(navigate, decodeURIComponent(path.slice(9)));
  else if (shared) {
    const g = shared[2] ? decodeGame(shared[1]) : null;
    current = g && !g.go ? new AnalysisScreen(navigate, sourceFromShared(shared[1], g)) : new SharedMode(navigate, shared[1]);
  }
  else if (path === '/me') current = new MeScreen(navigate);
  else if (path === '/match') current = new MatchScreen(navigate, parseMatchTc(new URLSearchParams(location.search).get('tc')?.replace(' ', '+') ?? null));
  else if (room && ROOM_ID_RE.test(room[1])) {
    const q = new URLSearchParams(location.search);
    const c = q.get('c');
    const want: ColorChoice | null = c === 'black' || c === 'white' || c === 'random' ? c : null;
    const tcRaw = q.get('tc')?.replace(' ', '+') ?? null;
    const tc = isTimeControl(tcRaw) ? tcRaw : tcRaw === 'none' ? null : undefined;
    const ruleRaw = q.get('rule');
    const rule = ruleRaw === 'renju' || ruleRaw === 'free' ? ruleRaw : undefined;
    // 建房参数只用一次，免得把带参数的地址分享出去
    if (location.search) history.replaceState(null, '', `/r/${room[1]}`);
    const size = Number(q.get('size'));
    const target = Number(q.get('target'));
    const go = q.get('game') === 'go' && isGoSize(size) && isGoTarget(target) ? { size, target } : undefined;
    current = new OnlineMode(navigate, room[1], { want, tc, rule, match: q.get('m') === '1', go });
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
  // 第一屏淡入以后，换页不再淡入（换页过渡另外做）
  if (!document.documentElement.classList.contains('booted')) setTimeout(() => document.documentElement.classList.add('booted'), 400);
  window.scrollTo(0, 0);
}

applyTheme();
document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
onLangChange(() => current?.rerender());
window.addEventListener('popstate', route);
route();
