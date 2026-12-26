import './styles.css';
import './mountain.css';
import './home.css';
import { getLang, onLangChange, onSwap, t } from './i18n.ts';
import { ROOM_ID_RE, isTimeControl } from './shared/protocol.ts';
import { MatchScreen, parseMatchTc } from './ui/match.ts';
import { takeRelay } from './ui/relay.ts';
import { HomeScreen, homeKind, savedSeat } from './ui/home.ts';
import { lastGame } from './ui/controls.ts';
import { setPeak, startPeak } from './ui/peak.ts';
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
import { swapWords } from './ui/words.ts';
import { guardTaps } from './ui/tap-guard.ts';
import { applyTheme } from './store/settings.ts';
import { LabScreen } from './ui/lab.ts';
import { SharedMode } from './modes/shared-mode.ts';
import { AnalysisScreen } from './ui/analysis.ts';
import { GoAnalysisScreen } from './go/go-analysis.ts';
import { decodeGame } from './game/share-code.ts';
import { getRecord } from './store/records.ts';
import { bindPull, endPull, setPullHost } from './ui/pull.ts';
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
/** 每一页离开时滚到哪：手指拖着返回时，上一页要先摆在原来的位置 */
const ys: number[] = [];
trail[index] = location.pathname + location.search;

function navigate(path: string, replace = false): void {
  // 再点一下当前这页：换页动画还没放完就不重建页面（重建会让动画一下子跳到结尾）
  if (path === location.pathname + location.search) return busy() ? undefined : route(false);
  if (replace) {
    history.replaceState({ i: index }, '', path);
    route(false);
    return;
  }
  ys[index] = window.scrollY;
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

/** 首页记住上次选的棋种 */
const homeOf = (path: string, search = ''): string => (path === '/' && !search && lastGame() === 'go' ? '/go' : path);

let held: { path: string; screen: Screen; title: string } | null = null;

function build(path: string): Screen {
  const room = path.match(/^\/r\/([^/]+)$/);
  const recAnalysis = path.match(/^\/records\/([^/]+)\/analysis$/);
  const shared = path.match(/^\/g\/([A-Za-z0-9_-]+)(\/analysis)?$/);
  const puzzle = path.match(/^\/puzzles\/([a-z0-9]+)$/);
  const learn = path.match(/^\/learn\/(gomoku|go)\/(\d+)$/);
  const rules = path.match(/^\/rules\/(gomoku|go)$/);
  const home = homeKind(path);
  if (home) {
    const screen = new HomeScreen(navigate, home, path === location.pathname ? location.search : '');
    screen.onPeak = (on) => setPeak(on ? 'home' : 'far');
    return screen;
  }
  if (path === '/go/ai') return new GoMode(navigate, 'ai');
  else if (path === '/go/local') return new GoMode(navigate, 'local');
  else if (path === '/go/full/ai') return new GoMode(navigate, 'ai', true);
  else if (path === '/go/full/local') return new GoMode(navigate, 'local', true);
  else if (path === '/analyze') return new LabScreen(navigate, 'gomoku');
  else if (path === '/go/analyze') return new LabScreen(navigate, 'go');
  else if (path === '/ai') return new AIMode(navigate);
  else if (path === '/local') return new LocalMode(navigate);
  else if (path === '/records') return new RecordsScreen(navigate);
  else if (recAnalysis) {
    const rec = getRecord(decodeURIComponent(recAnalysis[1]));
    // 完整围棋用 KataGo 复盘；吃子围棋没有复盘分析，打开棋谱回放
    if (rec && rec.game === 'go' && rec.go?.target === 0) return new GoAnalysisScreen(navigate, sourceFromRecord(rec));
    else return rec && rec.game !== 'go' ? new AnalysisScreen(navigate, sourceFromRecord(rec)) : new ReplayMode(navigate, decodeURIComponent(recAnalysis[1]));
  } else if (path.startsWith('/records/')) return new ReplayMode(navigate, decodeURIComponent(path.slice(9)));
  else if (shared) {
    const g = shared[2] ? decodeGame(shared[1]) : null;
    if (g && g.go?.target === 0) return new GoAnalysisScreen(navigate, sourceFromShared(shared[1], g));
    else return g && !g.go ? new AnalysisScreen(navigate, sourceFromShared(shared[1], g)) : new SharedMode(navigate, shared[1]);
  }
  else if (path === '/me') return new MeScreen(navigate);
  else if (path === '/puzzles') return new PuzzlesScreen(navigate);
  else if (puzzle) return new PuzzleScreen(navigate, puzzle[1]);
  else if (learn) return new LessonScreen(navigate, learn[1] as 'gomoku' | 'go', Number(learn[2]));
  else if (rules) return new RulesScreen(navigate, rules[1] as 'gomoku' | 'go', new URLSearchParams(location.search).has('full'));
  else if (path === '/match') return new MatchScreen(navigate, parseMatchTc(new URLSearchParams(location.search).get('tc')?.replace(' ', '+') ?? null));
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
    return new OnlineMode(navigate, room[1], { want, tc, rule, match: q.get('m') === '1', go });
  } else {
    document.title = `${t('notFound')} · ${t('siteName')}`;
    return {
      el: h('main', { class: 'page notfound' }, emptyState({ brush: t('errBrushLost'), text: t('notFound'), actions: [{ label: t('home'), primary: true, onClick: () => navigate('/') }] })),
      rerender: () => undefined,
      dispose: () => undefined,
    };
  }
}

const peakOf = (el: HTMLElement) => (el.matches('.home:not(.in)') ? 'home' : el.matches('.game') ? 'ghost' : 'far');

function route(back: boolean): void {
  // 上一段换页动画还没放完也不收尾：交给 swap 从当时的样子接着过渡
  const old = current;
  const path = homeOf(location.pathname.replace(/\/+$/, '') || '/', location.search);
  if (path === '/go' && location.pathname === '/') history.replaceState(history.state, '', '/go');
  // 首页换棋种、走近一处、退回来：同一幅画自己变，不换页
  const home = homeKind(path);
  if (home && old instanceof HomeScreen && !held) {
    old.turn(home, location.search);
    if (!queueStays(path)) matcher.stop();
    shownPath = location.pathname;
    trail[index] = location.pathname + location.search;
    return setPeak(peakOf(old.el));
  }
  old?.dispose();
  if (!queueStays(path)) matcher.stop();
  // 手指拖着返回时上一页已经建好、摆在底下了，直接接过来，不另建一份，也不再放换页动画
  const pulled = held?.path === path ? held.screen : null;
  if (held && !pulled) endPull();
  if (held && pulled) document.title = held.title;
  held = null;
  current = pulled ?? build(path);
  const from = shownPath;
  shownPath = location.pathname;
  trail[index] = location.pathname + location.search;
  const y = back && typeof history.state?.y === 'number' ? (history.state.y as number) : 0;
  // 背后那座山：首页是浓的，棋盘后面只剩影子，别的页面更淡
  setPeak(peakOf(current.el));
  // 规则页从哪来就回哪去；从正在下的棋里点进来的，只用返回按钮
  const prev = trail[index - 1];
  if (current instanceof RulesScreen) current.back = !prev ? '/puzzles' : /^\/(go|go\/capture|puzzles|records|me)?$/.test(prev) ? prev : undefined;
  if (current.back) bindPull(current);
  if (!pulled) swap(app, old?.el ?? null, current.el, { from, to: shownPath, back }, () => window.scrollTo(0, y));
  // 第一屏淡入以后，换页不再淡入（换页用上面的过渡）
  if (!document.documentElement.classList.contains('booted')) {
    setTimeout(() => document.documentElement.classList.add('booted'), 400);
  }
}

applyTheme();
document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
onLangChange(() => current?.rerender());
onSwap((apply) => swapWords(() => current?.el ?? null, apply));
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
  const enter = () => navigate(`/r/${id}?m=1`, location.pathname === '/match');
  if (!(current instanceof MatchScreen)) return enter();
  // 让人看见对面的船划过来，再开局
  current.arrived();
  setTimeout(enter, 900);
};
// 网站更新后，还开着的旧页面要按需加载的文件可能已经不在了：刷新一次就是新版（一分钟内只刷一次，免得断网时反复刷）
window.addEventListener('vite:preloadError', () => {
  const KEY = 'qipan.reloadedAt';
  if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return;
  sessionStorage.setItem(KEY, String(Date.now()));
  location.reload();
});
let wasTitle = '';
setPullHost({
  app,
  open(path) {
    wasTitle = document.title;
    const to = homeOf(path);
    held = { path: to, screen: build(to), title: '' };
    held.title = document.title;
    document.title = wasTitle;
    return { screen: held.screen, y: trail[index - 1] === path || trail[index - 1] === to ? (ys[index - 1] ?? 0) : 0 };
  },
  commit(path) {
    const y = scrollY;
    navigate(trail[index - 1] === held?.path ? held.path : path);
    scrollTo(0, y);
  },
  cancel(screen) {
    screen.dispose();
    held = null;
    document.title = wasTitle;
  },
});
trackTaps();
// 样式表和主脚本是同时下载的，Safari 不会替我们等它：样式没到就开场，画布量不到颜色和大小，山就出不来
const css = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].find((l) => l.href.includes('/assets/'));
if (css && !css.sheet) {
  await new Promise((ok) => {
    css.addEventListener('load', ok);
    css.addEventListener('error', ok);
  });
}
// 从 Mostone 主页过来的：那边最后一帧是一颗黑子，这里接住它，落到山脊上，山从它脚下洇开
const relay = takeRelay();
const first = homeKind(homeOf(location.pathname.replace(/\/+$/, '') || '/', location.search));
if (relay && first) {
  const v = savedSeat(first);
  document.documentElement.classList.add('booted');
  startPeak({ v, ready: performance.now() + relay.slide(v) });
  route(false);
  relay.land((current as Screen | null)?.el ?? app);
} else {
  startPeak();
  route(false);
}

// 离线缓存：线上版本注册 Service Worker（开发时不注册，免得缓存住热更新）
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  // 等画面都出来了再存：第一次来时不和山、船、亭子抢网速
  window.addEventListener('load', () => setTimeout(() => navigator.serviceWorker.register('/sw.js').catch(() => undefined), 4000));
}
