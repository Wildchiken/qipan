// 围棋：和电脑下、同屏双人。吃子围棋（先吃够几子赢）和完整围棋（停一手、点死子、数子）共用这一个页面。
// 对局存在本机，刷新或关掉再打开都能接着下。

import { t } from '../i18n.ts';
import { BLACK, WHITE, coordName, type Color, type GameResult } from '../game/rules.ts';
import { newRecordId, saveRecord } from '../store/records.ts';
import { settings } from '../store/settings.ts';
import { durationText } from '../modes/format.ts';
import { finishedGameActions } from '../modes/game-source.ts';
import { delay, readJSON, removeKey, writeJSON, type Navigate, type Screen } from '../modes/types.ts';
import { GameScreen, type ActionDef, type GameViewModel, type PlayerLine } from '../ui/game-screen.ts';
import { GoAIClient } from './ai-client.ts';
import { isGoLevel, type GoLevel } from './ai.ts';
import { KataClient } from './katago/client.ts';
import { isFullLevel, type FullLevel } from './katago/engine.ts';
import {
  DEFAULT_GO,
  KOMI,
  PASS,
  bothPassed,
  captureResult,
  countArea,
  isGoCfg,
  isGoTarget,
  isLegal,
  scoreResult,
  toggleDead,
  type GoCfg,
  type GoSize,
} from './rules.ts';
import { GoTimeline, fullLevelName, fullSubtitle, ghostHint, goLevelName, goSubtitle, marginText, takeStampText } from './view.ts';

export type GoKind = 'ai' | 'local';
export type GoRule = 'capture' | 'full';

export interface GoSettings extends GoCfg {
  level: GoLevel;
  /** 首页选的是吃子还是完整围棋 */
  rule: GoRule;
  fullSize: GoSize;
  fullLevel: FullLevel;
}

const SETTINGS_KEY = 'qipan.go.settings';
const gameKey = (kind: GoKind, full: boolean) => (full ? `qipan.go.full.${kind}` : `qipan.go.${kind}`);

interface SavedGoGame {
  v: 1;
  cfg: GoCfg;
  level: number;
  /** 人机：本人执哪方 */
  human: Color;
  moves: number[];
  /** 认输的一方 */
  resigned?: Color;
  libs: boolean;
  /** 完整围棋：确认过的死子（有这个就是数完了） */
  dead?: number[];
  /** 完整围棋：正在点的死子 */
  picking?: number[];
  id: string;
  startedAt: number;
  endedAt?: number;
}

const FULL_SIZES_OK = (v: unknown): v is GoSize => v === 9 || v === 13 || v === 19;

export function loadGoSettings(): GoSettings {
  const s = readJSON<Partial<GoSettings>>(SETTINGS_KEY);
  return {
    size: s?.size === 7 || s?.size === 9 ? s.size : DEFAULT_GO.size,
    target: isGoTarget(s?.target) ? s.target : DEFAULT_GO.target,
    level: isGoLevel(s?.level) ? s.level : 1,
    rule: s?.rule === 'full' ? 'full' : 'capture',
    fullSize: FULL_SIZES_OK(s?.fullSize) ? s.fullSize : 9,
    fullLevel: isFullLevel(s?.fullLevel) ? s.fullLevel : 2,
  };
}

export function saveGoSettings(s: GoSettings): void {
  writeJSON(SETTINGS_KEY, s);
}

/** 从首页开始新的一盘：记住选项，丢掉旧对局 */
export function startNewGoGame(kind: GoKind, s: GoSettings, full: boolean): void {
  saveGoSettings({ ...s, rule: full ? 'full' : 'capture' });
  removeKey(gameKey(kind, full));
}

/** 首页"继续对局"用：本机有没有没下完的围棋 */
export function unfinishedGo(kind: GoKind, full: boolean): { moves: number[]; size: number; level: number; yourTurn: boolean } | null {
  const g = readJSON<SavedGoGame>(gameKey(kind, full));
  if (g?.v !== 1 || !g.moves?.length || g.resigned || g.endedAt || g.dead || !isGoCfg(g.cfg) || (g.cfg.target === 0) !== full) return null;
  const tl = new GoTimeline(g.cfg.size);
  try {
    tl.setMoves(g.moves);
    if (!full && captureResult(tl.last, g.cfg.target)) return null;
    return { moves: g.moves, size: g.cfg.size, level: g.level, yourTurn: kind === 'ai' && tl.last.toMove === g.human };
  } catch {
    return null;
  }
}

export class GoMode implements Screen {
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private readonly ai: GoAIClient | null;
  /** 完整围棋：KataGo（人机想棋；同屏也用来估计死子） */
  private readonly kata: KataClient | null;
  private readonly tl: GoTimeline;
  private readonly full: boolean;
  private cfg: GoCfg;
  private level: number;
  private human: Color = BLACK;
  private moves: number[] = [];
  private result: GameResult | null = null;
  private resigned: Color | undefined;
  private libs: boolean;
  private thinking = false;
  /** 第一次用电脑：模型下载进度 0–1 */
  private loading: number | null = null;
  private aiError = false;
  /** 完整围棋终局后：正在点的死子；null 表示没在点 */
  private picking: Set<number> | null = null;
  private estimating = false;
  private dead: number[] | undefined;
  private token = 0;
  private disposed = false;
  private id = newRecordId();
  private startedAt = Date.now();
  private endedAt = 0;

  constructor(
    private readonly nav: Navigate,
    private readonly kind: GoKind,
    full = false,
  ) {
    this.full = full;
    const saved = readJSON<SavedGoGame>(gameKey(kind, full));
    const st = loadGoSettings();
    this.cfg = full ? { size: st.fullSize, target: 0 } : { size: st.size, target: st.target };
    this.level = full ? st.fullLevel : st.level;
    this.libs = !full && kind === 'ai' && st.level === 1;
    let restored = false;
    if (saved?.v === 1 && isGoCfg(saved.cfg) && (saved.cfg.target === 0) === full) {
      try {
        const tl = new GoTimeline(saved.cfg.size);
        tl.setMoves(saved.moves);
        this.cfg = saved.cfg;
        this.level = full ? (isFullLevel(saved.level) ? saved.level : 2) : isGoLevel(saved.level) ? saved.level : 1;
        this.human = saved.human === WHITE ? WHITE : BLACK;
        this.moves = [...saved.moves];
        this.resigned = saved.resigned;
        this.libs = !!saved.libs;
        this.dead = saved.dead;
        this.picking = saved.picking && !saved.dead ? new Set(saved.picking) : null;
        this.id = saved.id;
        this.startedAt = saved.startedAt;
        this.endedAt = saved.endedAt ?? 0;
        restored = true;
      } catch {
        // 存档坏了：开新的一盘
      }
    }
    this.tl = new GoTimeline(this.cfg.size);
    this.tl.setMoves(this.moves);
    this.result = this.computeResult();
    this.ai = kind === 'ai' && !full ? new GoAIClient() : null;
    this.kata = full ? new KataClient() : null;
    this.screen = new GameScreen({ onPlay: (i) => this.play(i), onBack: () => nav('/go'), nav, size: this.cfg.size });
    this.el = this.screen.el;
    this.el.classList.add('go');
    // 存档停在"双方都停了一手"但还没开始点死子：现在开始
    if (full && !this.result && bothPassed(this.tl.last) && !this.picking) this.startPicking();
    if (!restored) this.save();
    this.render();
    void this.maybeThink();
  }

  private computeResult(): GameResult | null {
    if (this.resigned) return { winner: (3 - this.resigned) as Color, reason: 'resign' };
    if (this.full) return this.dead ? scoreResult(countArea(this.tl.last.board, this.cfg.size, this.dead, KOMI)) : null;
    return captureResult(this.tl.last, this.cfg.target);
  }

  private save(): void {
    const data: SavedGoGame = {
      v: 1,
      cfg: this.cfg,
      level: this.level,
      human: this.human,
      moves: this.moves,
      resigned: this.resigned,
      libs: this.libs,
      dead: this.dead,
      picking: this.picking ? [...this.picking] : undefined,
      id: this.id,
      startedAt: this.startedAt,
      endedAt: this.endedAt || undefined,
    };
    writeJSON(gameKey(this.kind, this.full), data);
  }

  private get toMove(): Color {
    return this.tl.last.toMove;
  }

  private get aiColor(): Color {
    return (3 - this.human) as Color;
  }

  private canPlayNow(): boolean {
    if (this.result || this.thinking || this.picking) return false;
    return this.kind === 'local' || this.toMove === this.human;
  }

  private play(idx: number): void {
    if (!this.canPlayNow() || !isLegal(this.tl.last, idx)) return;
    this.push(idx);
    void this.maybeThink();
  }

  private pass(): void {
    if (!this.full || !this.canPlayNow()) return;
    this.push(PASS);
    void this.maybeThink();
  }

  private push(idx: number): void {
    this.moves.push(idx);
    this.tl.setMoves(this.moves);
    this.result = this.computeResult();
    if (this.result) this.finish();
    else if (this.full && bothPassed(this.tl.last)) this.startPicking();
    this.save();
    this.render();
  }

  // ---------------------------------------------------------------- 完整围棋：点死子、数子

  /** 双方都停了一手：先让电脑估计死子，玩家可以再点着改 */
  private startPicking(): void {
    this.picking = new Set();
    this.estimating = true;
    const my = ++this.token;
    void (async () => {
      try {
        const est = await this.kata!.estimate(this.moves, this.cfg.size, (a, b) => this.onProgress(my, a, b));
        if (my !== this.token || this.disposed || !this.picking) return;
        this.picking = new Set(est.dead);
      } catch {
        // 离线又没下载过模型：不自动标，玩家自己点
      }
      if (my !== this.token || this.disposed) return;
      this.estimating = false;
      this.loading = null;
      this.save();
      this.render();
    })();
  }

  private onProgress(my: number, loaded: number, total: number): void {
    if (my !== this.token || this.disposed) return;
    this.loading = Math.min(1, loaded / total);
    this.render();
  }

  private pick(idx: number): void {
    if (!this.picking || this.estimating) return;
    const board = this.tl.last.board;
    if (!board[idx]) return;
    this.picking = toggleDead(board, this.cfg.size, this.picking, idx);
    this.save();
    this.render();
  }

  private confirmScore(): void {
    if (!this.picking || this.estimating) return;
    this.dead = [...this.picking].sort((a, b) => a - b);
    this.picking = null;
    this.result = this.computeResult();
    this.finish();
    this.save();
    this.render();
  }

  /** 不同意数子：退回停一手之前，接着下 */
  private resumePlay(): void {
    if (!this.picking) return;
    this.token++;
    this.picking = null;
    this.estimating = false;
    this.loading = null;
    // 退掉最后一个停一手；人机时退到轮到本人下
    this.moves.pop();
    if (this.kind === 'ai' && (this.moves.length % 2 === 0 ? BLACK : WHITE) !== this.human && this.moves[this.moves.length - 1] === PASS) this.moves.pop();
    this.tl.setMoves(this.moves);
    this.save();
    this.render();
    void this.maybeThink();
  }

  // ----------------------------------------------------------------

  private finish(): void {
    if (!this.result) return;
    this.endedAt = Date.now();
    saveRecord({
      id: this.id,
      mode: this.kind,
      game: 'go',
      go: { ...this.cfg },
      moves: [...this.moves],
      result: this.result,
      dead: this.dead,
      me: this.kind === 'ai' ? this.human : undefined,
      level: this.kind === 'ai' ? this.level : undefined,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
    });
  }

  private async maybeThink(): Promise<void> {
    if (this.kind !== 'ai' || this.result || this.picking || this.disposed || this.toMove !== this.aiColor) return;
    const my = ++this.token;
    this.thinking = true;
    this.aiError = false;
    this.render();
    const t0 = performance.now();
    let move = -2;
    let resign = false;
    if (this.kata) {
      try {
        const r = await this.kata.move(this.moves, this.cfg.size, this.level as FullLevel, (a, b) => this.onProgress(my, a, b));
        if (!r) return;
        move = r.move;
        resign = !!r.resign;
      } catch {
        if (my !== this.token || this.disposed) return;
        this.thinking = false;
        this.loading = null;
        this.aiError = true;
        this.render();
        return;
      }
    } else {
      const res = await this.ai!.ask(this.moves, this.cfg.size, this.cfg.target, this.level as GoLevel);
      if (res.cancelled) return;
      move = res.move;
    }
    if (my !== this.token || this.disposed) return;
    this.loading = null;
    // 算得太快也稍等一下，像在思考
    const wait = 450 - (performance.now() - t0);
    if (wait > 0) await delay(wait);
    if (my !== this.token || this.disposed) return;
    this.thinking = false;
    if (resign) {
      this.resigned = this.aiColor;
      this.result = this.computeResult();
      this.finish();
      this.save();
      this.render();
    } else if (move === PASS && this.full) this.push(PASS);
    else if (move >= 0 && isLegal(this.tl.last, move)) this.push(move);
    else this.render();
  }

  private stopThinking(): void {
    this.token++;
    this.ai?.cancel();
    this.kata?.cancel();
    this.thinking = false;
    this.loading = null;
    this.estimating = false;
  }

  private canUndo(): boolean {
    if (this.resigned) return false;
    if (this.kind === 'local') return this.moves.length > 0;
    return this.moves.some((_, i) => (i % 2 === 0 ? BLACK : WHITE) === this.human);
  }

  private undo(): void {
    if (!this.canUndo()) return;
    this.stopThinking();
    if (this.kind === 'local') this.moves.pop();
    else {
      // 退回到自己上一手之前（连同电脑的应手一起退）
      let removedHuman = false;
      while (this.moves.length) {
        const c = (this.moves.length - 1) % 2 === 0 ? BLACK : WHITE;
        this.moves.pop();
        if (c === this.human) removedHuman = true;
        if (removedHuman && (this.moves.length % 2 === 0 ? BLACK : WHITE) === this.human) break;
      }
    }
    this.tl.setMoves(this.moves);
    this.picking = null;
    this.dead = undefined;
    this.result = this.computeResult();
    this.endedAt = 0;
    this.save();
    this.render();
    void this.maybeThink();
  }

  private resign(): void {
    if (this.result) return;
    this.screen.ask(t('confirmResign'), t('resign'), () => {
      if (this.result) return;
      this.stopThinking();
      this.picking = null;
      this.resigned = this.kind === 'ai' ? this.human : this.toMove;
      this.result = this.computeResult();
      this.finish();
      this.save();
      this.render();
    });
  }

  private askNewGame(): void {
    if (this.result || !this.moves.length) this.newGame();
    else this.screen.ask(t('confirmNewGame'), t('newGame'), () => this.newGame());
  }

  private newGame(): void {
    this.stopThinking();
    // 人机再来一局换先后手
    if (this.kind === 'ai' && this.moves.length) this.human = this.aiColor;
    this.moves = [];
    this.resigned = undefined;
    this.picking = null;
    this.dead = undefined;
    this.tl.setMoves(this.moves);
    this.result = null;
    this.id = newRecordId();
    this.startedAt = Date.now();
    this.endedAt = 0;
    this.save();
    this.render();
    void this.maybeThink();
  }

  private toggleLibs(): void {
    this.libs = !this.libs;
    this.save();
    this.render();
  }

  rerender(): void {
    this.render();
  }

  private levelName(): string {
    return this.full ? fullLevelName(this.level) : goLevelName(this.level);
  }

  private resultSub(r: GameResult): string {
    const who = (c: Color | undefined) => (c === BLACK ? t('blackStones') : t('whiteStones'));
    let how: string;
    if (r.reason === 'resign') how = this.kind === 'ai' ? (this.resigned === this.human ? t('youResigned') : t('aiResigned')) : `${who(this.resigned)} ${t('resign')}`;
    else if (r.reason === 'score') {
      const c = countArea(this.tl.last.board, this.cfg.size, this.dead ?? [], KOMI);
      how = t('goAreaLine', { b: c.black, w: c.white, k: KOMI });
    } else how = r.reason === 'capture' ? t('goByCapture', { n: this.cfg.target }) : t('goNoMoves');
    const cap = this.tl.last.captures;
    return [
      how,
      this.full ? '' : `${t('blackStones')} ${cap[BLACK]} : ${cap[WHITE]} ${t('whiteStones')}`,
      t('movesCount', { n: this.moves.length }),
      this.endedAt ? t('timeUsed', { t: durationText(this.endedAt - this.startedAt) }) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }

  private tally(c: Color): PlayerLine['tally'] {
    if (this.full) return null;
    const n = this.tl.last.captures[c];
    return { n: Math.min(n, this.cfg.target), of: this.cfg.target, stone: (3 - c) as Color, near: !this.result && this.cfg.target - n === 1 };
  }

  /** 完整围棋：信息栏里"执黑 · 提 3 子" */
  private sideSub(c: Color): string {
    const base = c === BLACK ? t('playsBlack') : t('playsWhite');
    if (!this.full) return base;
    const n = this.tl.last.captures[c];
    return n ? `${base} · ${t('goCapturedN', { n })}` : base;
  }

  private thinkingText(): string {
    if (this.loading !== null) return t('kataLoading', { p: Math.round(this.loading * 100) });
    return t('thinking');
  }

  private lastText(m: number): string {
    return m === PASS ? t('goPassed') : t('lastPlayed', { c: coordName(m, this.cfg.size) });
  }

  private render(): void {
    const r = this.result;
    const turn = this.toMove;
    const s = this.tl.last;
    const ai = this.kind === 'ai';
    const picking = this.picking;
    const actions: ActionDef[] = [{ id: 'undo', label: t('undo'), icon: 'undo', onClick: () => this.undo(), disabled: !this.canUndo() }];
    if (this.full) actions.push({ id: 'pass', label: t('goPass'), icon: 'pass', onClick: () => this.pass(), disabled: !this.canPlayNow() });
    else actions.push({ id: 'libs', label: t('seeLibs'), icon: 'libs', onClick: () => this.toggleLibs(), pressed: this.libs });
    actions.push({ id: 'resign', label: t('resign'), icon: 'resign', onClick: () => this.resign() }, { id: 'new', label: t('newGame'), icon: 'newGame', onClick: () => this.askNewGame() });
    let resultText: string | undefined;
    if (r) {
      const base = r.winner === 0 ? t('draw') : ai ? (r.winner === this.human ? t('youWin') : t('youLose')) : r.winner === BLACK ? t('blackWins') : t('whiteWins');
      resultText = r.reason === 'score' && r.margin ? `${base} ${marginText(r.margin)}` : base;
    }
    const fin = finishedGameActions(this.id, () => this.el, this.nav);
    const me = settings().nickname ?? t('you');
    const lastAI = ai ? [...this.moves].reverse().find((_, k) => (this.moves.length - 1 - k) % 2 === (this.aiColor === BLACK ? 0 : 1)) : undefined;
    const busy = this.thinking || this.estimating;
    const top: PlayerLine = ai
      ? {
          label: `${t('computer')} · ${this.levelName()}`,
          avatar: t('computerAvatar'),
          color: this.aiColor,
          thinking: busy,
          sub: busy ? this.thinkingText() : this.aiError ? t('kataFailed') : lastAI !== undefined && !r ? this.lastText(lastAI) : this.sideSub(this.aiColor),
          active: !r && !picking && turn === this.aiColor,
          tally: this.tally(this.aiColor),
        }
      : { label: t('whitePlayer'), color: WHITE, sub: !r && !picking && turn === WHITE ? t('whiteToMove') : this.sideSub(WHITE), active: !r && !picking && turn === WHITE, tally: this.tally(WHITE) };
    const bottom: PlayerLine = ai
      ? {
          label: me,
          avatar: me[0],
          color: this.human,
          sub: !r && !picking && turn === this.human && !this.thinking ? t('yourTurn') : `${this.sideSub(this.human)} · ${t('moveNo', { n: this.moves.length + (r ? 0 : 1) })}`,
          active: !r && !picking && turn === this.human,
          mine: true,
          tally: this.tally(this.human),
        }
      : { label: t('blackPlayer'), color: BLACK, sub: !r && !picking && turn === BLACK ? t('blackToMove') : this.sideSub(BLACK), active: !r && !picking && turn === BLACK, tally: this.tally(BLACK) };

    // 点死子时：棋盘上画出地盘，下面一张卡片说明和按钮
    let notice: GameViewModel['notice'] = null;
    if (picking) {
      const c = countArea(s.board, this.cfg.size, picking, KOMI);
      const lead = c.margin > 0 ? t('goBlackAhead', { n: marginText(c.margin) }) : c.margin < 0 ? t('goWhiteAhead', { n: marginText(-c.margin) }) : t('draw');
      notice = {
        text: this.estimating ? t('goJudging') : `${t('goPickHelp')} ${t('goAreaLine', { b: c.black, w: c.white, k: KOMI })} · ${lead}`,
        actions: this.estimating
          ? []
          : [
              { id: 'confirm-score', label: t('goConfirmScore'), primary: true, onClick: () => this.confirmScore() },
              { id: 'resume', label: t('goResume'), onClick: () => this.resumePlay() },
            ],
      };
    } else if (this.aiError && !r) {
      notice = { text: t('kataFailedHelp'), actions: [{ id: 'retry', label: t('retry'), primary: true, onClick: () => void this.maybeThink() }] };
    } else if (this.full && !r && this.moves[this.moves.length - 1] === PASS) {
      notice = { text: t('goOtherPassed') };
    }

    const title = ai ? `${this.full ? t('goFullTitle') : t('goTitle')} · ${this.levelName()}` : `${this.full ? t('goFullTitle') : t('goTitle')} · ${t('playLocal')}`;
    const final = !!(r && this.dead);
    const vm: GameViewModel = {
      title,
      subtitle: this.full ? fullSubtitle(this.cfg.size) : goSubtitle(this.cfg.size, this.cfg.target),
      startTip: this.full ? t('goFullTip') : t('goTip'),
      docTitle: `${title} · ${t('gameGo')}`,
      moves: this.moves,
      result: r,
      resultText,
      resultSub: r ? this.resultSub(r) : undefined,
      perspective: ai ? this.human : undefined,
      canPlay: this.canPlayNow(),
      turnColor: turn,
      top,
      bottom,
      notice,
      actions: r || picking ? [] : actions,
      endActions: [
        { id: 'again', label: t('rematch'), primary: true, onClick: () => this.newGame() },
        // 完整围棋下完可以复盘（吃子围棋没有）
        ...(this.full && r ? [{ ...fin.analysis, primary: false }] : []),
        fin.share,
        ...(r?.reason === 'resign' ? [] : [{ id: 'undo', label: t('undo'), onClick: () => this.undo() }]),
      ],
      positionAt: (n) => {
        const p = this.tl.position(n, this.libs);
        if (n !== this.moves.length) return p;
        const dead = picking ? [...picking] : final ? this.dead! : null;
        if (!dead) return p;
        return { ...p, dead, territory: countArea(s.board, this.cfg.size, dead, KOMI).owner };
      },
      onPick: picking && !this.estimating ? (idx) => this.pick(idx) : null,
      ghostHint: (idx) => ghostHint(s, idx, this.cfg.target),
      stamp: s.lastTaken.length ? { key: this.moves.length, text: takeStampText(s.lastTaken.length) } : null,
    };
    this.screen.render(vm);
  }

  dispose(): void {
    this.disposed = true;
    this.token++;
    this.ai?.dispose();
    this.kata?.dispose();
    this.screen.dispose();
  }
}
