// 人机对局。对局存在本机，刷新或关掉再打开都能接着下。

import type { AIRequest } from '../ai/worker.ts';
import { WorkerClient } from '../ai/worker-client.ts';
import { LEVELS, levelConfig } from '../ai/levels.ts';
import { levelName, t } from '../i18n.ts';
import { BLACK, SIZE, WHITE, backTo, coordName, colorOfMove, forbiddenPoints, legalFor, other, replay, type Color, type GameResult, type Rule } from '../game/rules.ts';
import { newRecordId, saveRecord } from '../store/records.ts';
import { finishedGameActions } from './game-source.ts';
import { Coach, levelStep, recordLine, retryNotice, type Retry } from './coach.ts';
import { matcher } from './matcher.ts';
import { settings } from '../store/settings.ts';
import { durationText } from './format.ts';
import { GameScreen, type ActionDef, type GameViewModel } from '../ui/game-screen.ts';
import { delay, readJSON, removeKey, writeJSON, type Navigate, type Screen } from './types.ts';

export type ColorChoice = 'black' | 'white' | 'random';

export interface AISettings {
  level: number;
  color: ColorChoice;
  /** 职业规则：黑棋有禁手，没有摆子开局 */
  rule: Rule;
}

const SETTINGS_KEY = 'qipan.ai.settings';
const GAME_KEY = 'qipan.ai.game';

interface SavedGame {
  v: 1;
  level: number;
  human: Color;
  choice: ColorChoice;
  /** 老存档没有，就是自由规则 */
  rule?: Rule;
  moves: number[];
  resigned: boolean;
  retry?: Retry;
  id?: string;
  startedAt?: number;
  endedAt?: number;
}

export function loadAISettings(): AISettings {
  const s = readJSON<AISettings>(SETTINGS_KEY);
  return {
    level: s && s.level >= 1 && s.level <= LEVELS.length ? s.level : 1,
    color: s && ['black', 'white', 'random'].includes(s.color) ? s.color : 'black',
    rule: s?.rule === 'renju' ? 'renju' : 'free',
  };
}

/** 首页改了难度、颜色：先记下来（还没开局） */
export function saveAISettings(settings: AISettings): void {
  writeJSON(SETTINGS_KEY, settings);
}

/** 从首页开始新的一盘：记住选项，丢掉旧对局 */
export function startNewAIGame(settings: AISettings): void {
  writeJSON(SETTINGS_KEY, settings);
  removeKey(GAME_KEY);
}

/** 排队时先和电脑下：有没下完的就接着下，否则按现在的设置开新的一盘 */
export function keepOrNewAIGame(): void {
  const s = readJSON<SavedGame>(GAME_KEY);
  try {
    if (s?.moves?.length && !s.resigned && !replay(s.moves, SIZE, s.rule).result) return;
  } catch {
    // 存档坏了就开新的
  }
  removeKey(GAME_KEY);
}

const pickColor = (choice: ColorChoice): Color =>
  choice === 'black' ? BLACK : choice === 'white' ? WHITE : Math.random() < 0.5 ? BLACK : WHITE;

export class AIMode implements Screen {
  readonly back = '/';
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private readonly ai = new WorkerClient<AIRequest>(() => new Worker(new URL('../ai/worker.ts', import.meta.url), { type: 'module' }));
  private moves: number[] = [];
  private result: GameResult | null = null;
  private human: Color = BLACK;
  private level = 2;
  private choice: ColorChoice = 'black';
  private rule: Rule = 'free';
  private thinking = false;
  private hinting = false;
  private hintMove = -1;
  /** 电脑线程没载入 */
  private aiError = false;
  /** 从中间某一手重新下的（不算战绩） */
  private retry: Retry | null = null;
  private readonly coach = new Coach({ show: (n) => this.screen.lookAt(n), retry: (n, was) => this.retryFrom(n, was) });
  private token = 0;
  private disposed = false;
  private gameId = newRecordId();
  private startedAt = Date.now();
  private endedAt = 0;

  /** 上次画的时候是不是在排队匹配 */
  private queued = matcher.active;
  private readonly unsub = matcher.subscribe(() => {
    if (this.queued === matcher.active || this.disposed) return;
    this.queued = matcher.active;
    this.render();
  });

  private readonly nav: Navigate;

  constructor(nav: Navigate) {
    this.nav = nav;
    this.screen = new GameScreen({ onPlay: (i) => this.play(i), onBack: () => nav('/'), nav });
    this.el = this.screen.el;
    const saved = readJSON<SavedGame>(GAME_KEY);
    if (saved?.v === 1 && this.restore(saved)) {
      // 接着上次的对局
    } else {
      const s = loadAISettings();
      this.level = s.level;
      this.choice = s.color;
      this.rule = s.rule;
      this.human = pickColor(s.color);
      this.save();
    }
    this.render();
    this.maybeThink();
  }

  private restore(saved: SavedGame): boolean {
    try {
      this.rule = saved.rule === 'renju' ? 'renju' : 'free';
      const r = replay(saved.moves, SIZE, this.rule);
      this.moves = [...saved.moves];
      this.level = Math.min(LEVELS.length, Math.max(1, saved.level));
      this.human = saved.human === WHITE ? WHITE : BLACK;
      this.choice = saved.choice ?? 'black';
      this.retry = saved.retry ?? null;
      this.result = r.result ?? (saved.resigned ? { winner: other(this.human), reason: 'resign' } : null);
      if (saved.id) this.gameId = saved.id;
      if (saved.startedAt) this.startedAt = saved.startedAt;
      this.endedAt = saved.endedAt ?? 0;
      return true;
    } catch {
      return false;
    }
  }

  private save(): void {
    const data: SavedGame = {
      v: 1,
      level: this.level,
      human: this.human,
      choice: this.choice,
      rule: this.rule,
      moves: this.moves,
      resigned: this.result?.reason === 'resign',
      retry: this.retry ?? undefined,
      id: this.gameId,
      startedAt: this.startedAt,
      endedAt: this.endedAt || undefined,
    };
    writeJSON(GAME_KEY, data);
  }

  private hasHumanMove(): boolean {
    return this.moves.some((_, i) => colorOfMove(i) === this.human);
  }

  private get aiColor(): Color {
    return other(this.human);
  }

  private humanToMove(): boolean {
    return !this.result && !this.thinking && colorOfMove(this.moves.length) === this.human;
  }

  private play(idx: number): void {
    if (!this.humanToMove() || !legalFor(replay(this.moves, SIZE, this.rule).board, idx, this.human, this.rule)) return;
    // 不等提示算完：直接让电脑应这一手
    if (this.hinting) this.stopThinking();
    this.hintMove = -1;
    this.push(idx);
    this.maybeThink();
  }

  /** 黑棋现在的禁手点。执白的人也看得到：把黑棋逼到那儿就赢了 */
  private banned(): number[] | null {
    if (this.rule !== 'renju' || this.result) return null;
    const key = this.moves.join('.');
    if (key !== this.bannedKey) {
      this.bannedKey = key;
      this.bannedCache = forbiddenPoints(replay(this.moves, SIZE, this.rule).board);
    }
    return this.bannedCache;
  }

  private bannedKey = '';
  private bannedCache: number[] = [];

  private push(idx: number): void {
    this.moves.push(idx);
    this.result = replay(this.moves, SIZE, this.rule).result;
    if (this.result) this.finish();
    this.save();
    this.render();
  }

  /** 一盘结束：记下结束时间，存进对局记录 */
  private finish(): void {
    if (!this.result) return;
    this.endedAt = Date.now();
    saveRecord({
      id: this.gameId,
      mode: 'ai',
      moves: [...this.moves],
      result: this.result,
      me: this.human,
      level: this.level,
      ...(this.rule === 'renju' ? { rule: this.rule, openEnd: 0 } : {}),
      retry: this.retry ? true : undefined,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
    });
  }

  private async maybeThink(): Promise<void> {
    if (this.result || this.disposed || colorOfMove(this.moves.length) !== this.aiColor) return;
    const my = ++this.token;
    this.thinking = true;
    this.aiError = false;
    this.render();
    const t0 = performance.now();
    const res = await this.ai.ask({ moves: this.moves, level: this.level, rule: this.rule });
    if (my !== this.token || this.disposed || res.cancelled) return;
    if (res.failed) {
      this.thinking = false;
      this.aiError = true;
      this.render();
      return;
    }
    const wait = levelConfig(this.level).minDelayMs - (performance.now() - t0);
    if (wait > 0) await delay(wait);
    if (my !== this.token || this.disposed) return;
    this.thinking = false;
    if (res.move >= 0) this.push(res.move);
    else this.render();
  }

  private stopThinking(): void {
    this.token++;
    this.ai.cancel();
    this.thinking = false;
    this.hinting = false;
    this.aiError = false;
  }

  private undo(): void {
    if (!this.hasHumanMove()) return;
    this.stopThinking();
    if (this.result) this.branch({ n: -1, was: null });
    this.moves = backTo(this.moves, this.human);
    this.hintMove = -1;
    this.result = replay(this.moves, SIZE, this.rule).result;
    this.save();
    this.render();
    this.maybeThink();
  }

  private async hint(): Promise<void> {
    if (!this.humanToMove() || this.hinting) return;
    this.hinting = true;
    this.aiError = false;
    this.render();
    const my = this.token;
    const res = await this.ai.ask({ moves: this.moves, level: 4, rule: this.rule, hint: true });
    if (my !== this.token || this.disposed || res.cancelled) return;
    this.hinting = false;
    this.aiError = !!res.failed;
    this.hintMove = res.move;
    this.render();
  }

  private resign(): void {
    if (this.result) return;
    this.screen.ask(t('confirmResign'), t('resign'), () => {
      if (this.result) return;
      this.stopThinking();
      this.result = { winner: this.aiColor, reason: 'resign' };
      this.finish();
      this.save();
      this.render();
    });
  }

  private askNewGame(): void {
    if (this.result || !this.moves.length) this.newGame();
    else this.screen.ask(t('confirmNewGame'), t('newGame'), () => this.newGame());
  }

  /** 下完的一盘留在棋谱里，接下来的另算一盘 */
  private branch(retry: Retry): void {
    this.coach.stop();
    this.retry = retry;
    this.gameId = newRecordId();
    this.startedAt = Date.now();
    this.endedAt = 0;
  }

  /** 回到转折点那一手之前，换个下法 */
  private retryFrom(n: number, was: number): void {
    this.stopThinking();
    this.branch({ n, was });
    this.moves = this.moves.slice(0, n);
    this.result = null;
    this.hintMove = -1;
    this.save();
    this.render();
    window.scrollTo({ top: 0 });
  }

  private newGame(level = this.level): void {
    this.stopThinking();
    this.coach.stop();
    this.retry = null;
    if (level !== this.level) {
      this.level = level;
      saveAISettings({ level, color: this.choice, rule: this.rule });
    }
    this.moves = [];
    this.result = null;
    this.hintMove = -1;
    this.human = pickColor(this.choice);
    this.gameId = newRecordId();
    this.startedAt = Date.now();
    this.endedAt = 0;
    this.save();
    this.render();
    this.maybeThink();
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const r = this.result;
    const turn = colorOfMove(this.moves.length);
    const actions: ActionDef[] = [
      { id: 'undo', label: t('undo'), icon: 'undo', onClick: () => this.undo(), disabled: !this.hasHumanMove() },
      {
        id: 'hint',
        label: this.hinting ? t('thinking') : t('hint'),
        icon: 'hint',
        onClick: () => void this.hint(),
        disabled: this.hinting || !this.humanToMove(),
      },
      { id: 'resign', label: t('resign'), icon: 'resign', onClick: () => this.resign(), disabled: !this.moves.length },
      { id: 'new', label: t('newGame'), icon: 'newGame', onClick: () => this.askNewGame(), disabled: !this.moves.length },
    ];
    let resultText: string | undefined;
    let resultSub: string | undefined;
    if (r) {
      resultText = r.winner === 0 ? t('draw') : r.winner === this.human ? t('youWin') : t('youLose');
      const how = r.reason === 'five' ? t('byFive') : r.reason === 'resign' ? t('youResigned') : t('boardFull');
      resultSub = [how, t('movesCount', { n: this.moves.length }), this.endedAt ? t('timeUsed', { t: durationText(this.endedAt - this.startedAt) }) : '']
        .filter(Boolean)
        .join(' · ');
    }
    const lastAI = [...this.moves].reverse().find((_, k) => colorOfMove(this.moves.length - 1 - k) === this.aiColor);
    const me = settings().nickname;
    const fin = finishedGameActions(this.gameId, () => this.el, this.nav);
    const step = r ? levelStep(r.winner === this.human, r.winner === this.aiColor, this.level, LEVELS.length) : null;
    const again = r ? null : retryNotice(this.retry, this.moves.length, SIZE);
    const coach = r && r.winner === this.aiColor ? this.coach.card('gomoku', this.moves, SIZE, this.human, this.rule) : null;
    const vm: GameViewModel = {
      title: `${t('playAI')} · ${levelName(this.level)}`,
      subtitle: this.rule === 'renju' ? t('ruleRenju') : undefined,
      moves: this.moves,
      result: r,
      resultText,
      resultSub,
      perspective: this.human,
      canPlay: this.humanToMove(),
      turnColor: turn,
      banned: this.banned(),
      legend: this.rule === 'renju' && !r ? { ban: true } : null,
      top: {
        label: `${t('computer')} · ${levelName(this.level)}`,
        avatar: t('computerAvatar'),
        color: this.aiColor,
        thinking: this.thinking,
        sub: this.aiColor === BLACK ? t('playsBlack') : t('playsWhite'),
        status: this.thinking ? t('thinking') : lastAI !== undefined && !r ? t('lastPlayed', { c: coordName(lastAI) }) : '',
        active: !r && turn === this.aiColor,
      },
      bottom: {
        label: me ?? t('you'),
        avatar: (me ?? t('you'))[0],
        color: this.human,
        sub: `${this.human === BLACK ? t('playsBlack') : t('playsWhite')} · ${t('moveNo', { n: this.moves.length + (r ? 0 : 1) })}`,
        status: !r && turn === this.human && !this.thinking ? t('yourTurn') : '',
        active: !r && turn === this.human,
        mine: true,
      },
      actions: r ? [] : actions,
      endActions: [
        { id: 'again', label: t('rematch'), primary: true, onClick: () => this.newGame() },
        ...(step ? [{ id: 'level-step', label: t(step > this.level ? 'levelUpTo' : 'levelDownTo', { l: levelName(step) }), icon: step > this.level ? ('up' as const) : ('down' as const), onClick: () => this.newGame(step) }] : []),
        { ...fin.analysis, primary: false },
        fin.share,
        // 输了（或和了）可以只退最后一步；赢了、认输不放
        ...(r?.reason === 'resign' || r?.winner === this.human ? [] : [{ id: 'undo', label: t('undo'), onClick: () => this.undo() }]),
      ],
      record: r ? recordLine('gomoku', this.level, LEVELS.length, levelName(this.level), !!this.retry) : undefined,
      coach,
      notesAt: (n) => this.coach.notesAt(n),
      notice: this.aiError && !r
        ? { text: t('aiFailedHelp'), actions: [{ id: 'retry', label: t('retry'), primary: true, onClick: () => (this.humanToMove() ? void this.hint() : void this.maybeThink()) }] }
        : this.hintMove >= 0
        ? { text: t('hintShown') }
        : again
        ? { text: again }
        : matcher.active
          ? { text: t('queueing'), slim: true, actions: [{ id: 'stop-queue', label: t('stopQueue'), onClick: () => matcher.stop() }] }
          : null,
      ghost: this.hintMove,
    };
    this.screen.render(vm);
  }

  dispose(): void {
    this.disposed = true;
    this.unsub();
    this.coach.stop();
    this.token++;
    this.ai.dispose();
    this.screen.dispose();
  }
}
