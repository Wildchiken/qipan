import './styles.css';
import { prepareFiber } from './ui/board';
import { getLang, onLangChange, t } from './i18n.ts';
import { ROOM_ID_RE, isTimeControl } from './shared/protocol.ts';
import { MatchScreen, parseMatchTc } from './ui/match.ts';
import { HomeScreen, lastGame } from './ui/home.ts';
import { GoHome } from './go/go-home.ts';
import { GoMode } from './go/go-mode.ts';
import { isGoCfg } from './go/rules.ts';
import { AIMode, type ColorChoice } from './modes/ai-mode.ts';
import { LocalMode } from './modes/local-mode.ts';
import { OnlineMode } from './modes/online-mode.ts';
import type { Screen } from './modes/types.ts';
import { h } from './ui/dom.ts';
import { emptyState } from './ui/empty.ts';
import { RecordsScreen } from './ui/records.ts';
import { MeScreen } from './ui/me.ts';
import { PuzzlesScreen } from './ui/puzzles.ts';
import { PuzzleScreen } from './ui/puzzle-screen.ts';
import { LessonScreen, RulesScreen } from './ui/learn.ts';
import { ReplayMode } from './modes/replay-mode.ts';
import { watchInstall } from './store/install.ts';
import { guardTaps } from './ui/tap-guard.ts';
import { applyTheme } from './store/settings.ts';
import { LabScreen } from './ui/lab.ts';
import { SharedMode } from './modes/shared-mode.ts';
import { AnalysisScreen } from './ui/analysis.ts';
import { GoAnalysisScreen } from './go/go-analysis.ts';
import { decodeGame } from './game/share-code.ts';
import { getRecord } from './store/records.ts';
import { busy, swap, trackTaps } from './ui/transition.ts';
import { matcher, queueStays } from './modes/matcher.ts';
import { playJoin } from './ui/sound.ts';
import { sourceFromRecord, sourceFromShared } from './modes/game-source.ts';

watchInstall();
guardTaps();

const app = document.getElementById('app')!;
let current: Screen | null = null;
// 历史记录里记下第几页和离开时滚到哪：用来判断前进还是后退、后退时回到原来的位置
let index = typeof history.state?.i === 'number' ? (history.state.i as number) : 0;
let shownPath = location.pathname;
if (!history.state) history.replaceState({ i: 0 }, '');
history.scrollRestoration = 'manual';

// 本次打开以来每一页的地址：页面里的"返回"如果正好回到上一页，就走浏览器后退（能回到原来的滚动位置）
const trail: string[] = [];
trail[index] = location.pathname + location.search;

function navigate(path: string, replace = false): void {
  // 再点一下当前这页：换页动画还没放完就不重建页面（重建会让动画一下子跳到结尾）
  if (path === location.pathname + location.search) return busy() ? undefined : route(false);
  if (replace) {
    history.replaceState({ i: index }, '', path);
    route(false);
    return;
  }
  history.replaceState({ ...history.state, i: index, y: window.scrollY }, '');
  if (index > 0 && trail[index - 1] === path) {
    history.back();
    return;
  }
  index += 1;
  trail.length = index;
  trail[index] = path;
  history.pushState({ i: index }, '', path);
  route(false);
}

function route(back: boolean): void {
  // 上一段换页动画还没放完也不收尾：交给 swap 从当时的样子接着过渡
  const old = current;
  old?.dispose();
  current = null;
  let path = location.pathname.replace(/\/+$/, '') || '/';
  // 首页记住上次选的棋种
  if (path === '/' && !location.search && lastGame() === 'go') {
    history.replaceState(history.state, '', '/go');
    path = '/go';
  }
  if (!queueStays(path)) matcher.stop();
  const room = path.match(/^\/r\/([^/]+)$/);
  const recAnalysis = path.match(/^\/records\/([^/]+)\/analysis$/);
  const shared = path.match(/^\/g\/([A-Za-z0-9_-]+)(\/analysis)?$/);
  const puzzle = path.match(/^\/puzzles\/([a-z0-9]+)$/);
  const learn = path.match(/^\/learn\/(gomoku|go)\/(\d+)$/);
  const rules = path.match(/^\/rules\/(gomoku|go)$/);
  if (path === '/') current = new HomeScreen(navigate);
  else if (path === '/go') current = new GoHome(navigate);
  else if (path === '/go/capture') current = new GoHome(navigate, false);
  else if (path === '/go/ai') current = new GoMode(navigate, 'ai');
  else if (path === '/go/local') current = new GoMode(navigate, 'local');
  else if (path === '/go/full/ai') current = new GoMode(navigate, 'ai', true);
  else if (path === '/go/full/local') current = new GoMode(navigate, 'local', true);
  else if (path === '/analyze') current = new LabScreen(navigate, 'gomoku');
  else if (path === '/go/analyze') current = new LabScreen(navigate, 'go');
  else if (path === '/ai') current = new AIMode(navigate);
  else if (path === '/local') current = new LocalMode(navigate);
  else if (path === '/records') current = new RecordsScreen(navigate);
  else if (recAnalysis) {
    const rec = getRecord(decodeURIComponent(recAnalysis[1]));
    // 完整围棋用 KataGo 复盘；吃子围棋没有复盘分析，打开棋谱回放
    if (rec && rec.game === 'go' && rec.go?.target === 0) current = new GoAnalysisScreen(navigate, sourceFromRecord(rec));
    else current = rec && rec.game !== 'go' ? new AnalysisScreen(navigate, sourceFromRecord(rec)) : new ReplayMode(navigate, decodeURIComponent(recAnalysis[1]));
  } else if (path.startsWith('/records/')) current = new ReplayMode(navigate, decodeURIComponent(path.slice(9)));
  else if (shared) {
    const g = shared[2] ? decodeGame(shared[1]) : null;
    if (g && g.go?.target === 0) current = new GoAnalysisScreen(navigate, sourceFromShared(shared[1], g));
    else current = g && !g.go ? new AnalysisScreen(navigate, sourceFromShared(shared[1], g)) : new SharedMode(navigate, shared[1]);
  }
  else if (path === '/me') current = new MeScreen(navigate);
  else if (path === '/puzzles') current = new PuzzlesScreen(navigate);
  else if (puzzle) current = new PuzzleScreen(navigate, puzzle[1]);
  else if (learn) current = new LessonScreen(navigate, learn[1] as 'gomoku' | 'go', Number(learn[2]));
  else if (rules) current = new RulesScreen(navigate, rules[1] as 'gomoku' | 'go', new URLSearchParams(location.search).has('full'));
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
    if (location.search) history.replaceState(history.state, '', `/r/${room[1]}`);
    const cfg = { size: Number(q.get('size')), target: Number(q.get('target') ?? NaN) };
    const go = q.get('game') === 'go' && isGoCfg(cfg) ? cfg : undefined;
    current = new OnlineMode(navigate, room[1], { want, tc, rule, match: q.get('m') === '1', go });
  } else {
    document.title = `${t('notFound')} · ${t('siteName')}`;
    current = {
      el: h('main', { class: 'page notfound' }, emptyState({ brush: t('errBrushLost'), text: t('notFound'), actions: [{ label: t('home'), primary: true, onClick: () => navigate('/') }] })),
      rerender: () => undefined,
      dispose: () => undefined,
    };
  }
  const from = shownPath;
  shownPath = location.pathname;
  trail[index] = location.pathname + location.search;
  const y = back && typeof history.state?.y === 'number' ? (history.state.y as number) : 0;
  swap(app, old?.el ?? null, current.el, { from, to: shownPath, back }, () => window.scrollTo(0, y));
  // 第一屏淡入以后，换页不再淡入（换页用上面的过渡）
  if (!document.documentElement.classList.contains('booted')) {
    setTimeout(() => document.documentElement.classList.add('booted'), 400);
    // 第一屏没有棋盘时，也趁空先把棋盘纸纹做好
    setTimeout(prepareFiber, 700);
  }
}

applyTheme();
document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
onLangChange(() => current?.rerender());
window.addEventListener('popstate', () => {
  const i = typeof history.state?.i === 'number' ? (history.state.i as number) : 0;
  const back = i < index;
  index = i;
  trail[index] = location.pathname + location.search;
  route(back);
});
// 配上了：在等待页就顶替它（从对局返回不会又去排队）；在别的页面就另开一页，回来还能接着
matcher.onMatched = (id) => {
  playJoin();
  navigate(`/r/${id}?m=1`, location.pathname === '/match');
};
// 网站更新后，还开着的旧页面要按需加载的文件可能已经不在了：刷新一次就是新版（一分钟内只刷一次，免得断网时反复刷）
window.addEventListener('vite:preloadError', () => {
  const KEY = 'qipan.reloadedAt';
  if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return;
  sessionStorage.setItem(KEY, String(Date.now()));
  location.reload();
});
trackTaps();
route(false);

// 离线缓存：线上版本注册 Service Worker（开发时不注册，免得缓存住热更新）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
