// 吃子围棋：和电脑下、同屏双人。对局存在本机，刷新或关掉再打开都能接着下。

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
import { DEFAULT_GO, captureResult, isGoSize, isGoTarget, isLegal, type GoCfg } from './rules.ts';
import { GoTimeline, ghostHint, goLevelName, goSubtitle, takeStampText } from './view.ts';

export type GoKind = 'ai' | 'local';

export interface GoSettings extends GoCfg {
  level: GoLevel;
}

const SETTINGS_KEY = 'qipan.go.settings';
const gameKey = (kind: GoKind) => `qipan.go.${kind}`;

interface SavedGoGame {
  v: 1;
  cfg: GoCfg;
  level: GoLevel;
  /** 人机：本人执哪方 */
  human: Color;
  moves: number[];
  /** 认输的一方 */
  resigned?: Color;
  libs: boolean;
  id: string;
  startedAt: number;
  endedAt?: number;
}

export function loadGoSettings(): GoSettings {
  const s = readJSON<Partial<GoSettings>>(SETTINGS_KEY);
  return {
    size: isGoSize(s?.size) ? s.size : DEFAULT_GO.size,
    target: isGoTarget(s?.target) ? s.target : DEFAULT_GO.target,
    level: isGoLevel(s?.level) ? s.level : 1,
  };
}

export function saveGoSettings(s: GoSettings): void {
  writeJSON(SETTINGS_KEY, s);
}

/** 从首页开始新的一盘：记住选项，丢掉旧对局 */
export function startNewGoGame(kind: GoKind, s: GoSettings): void {
  saveGoSettings(s);
  removeKey(gameKey(kind));
}

/** 首页"继续对局"用：本机有没有没下完的吃子围棋 */
export function unfinishedGo(kind: GoKind): { moves: number[]; size: number; level: GoLevel; yourTurn: boolean } | null {
  const g = readJSON<SavedGoGame>(gameKey(kind));
  if (g?.v !== 1 || !g.moves?.length || g.resigned || g.endedAt || !isGoSize(g.cfg?.size)) return null;
  const tl = new GoTimeline(g.cfg.size);
  try {
    tl.setMoves(g.moves);
    if (captureResult(tl.last, g.cfg.target)) return null;
    return { moves: g.moves, size: g.cfg.size, level: g.level, yourTurn: kind === 'ai' && tl.last.toMove === g.human };
  } catch {
    return null;
  }
}

export class GoMode implements Screen {
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private readonly ai: GoAIClient | null;
  private readonly tl: GoTimeline;
  private cfg: GoCfg;
  private level: GoLevel;
  private human: Color = BLACK;
  private moves: number[] = [];
  private result: GameResult | null = null;
  private resigned: Color | undefined;
  private libs: boolean;
  private thinking = false;
  private token = 0;
  private disposed = false;
  private id = newRecordId();
  private startedAt = Date.now();
  private endedAt = 0;

  constructor(
    private readonly nav: Navigate,
    private readonly kind: GoKind,
  ) {
    const saved = readJSON<SavedGoGame>(gameKey(kind));
    const st = loadGoSettings();
    this.cfg = { size: st.size, target: st.target };
    this.level = st.level;
    this.libs = kind === 'ai' && st.level === 1;
    let restored = false;
    if (saved?.v === 1 && isGoSize(saved.cfg?.size) && isGoTarget(saved.cfg?.target)) {
      try {
        const tl = new GoTimeline(saved.cfg.size);
        tl.setMoves(saved.moves);
        this.cfg = saved.cfg;
        this.level = isGoLevel(saved.level) ? saved.level : 1;
        this.human = saved.human === WHITE ? WHITE : BLACK;
        this.moves = [...saved.moves];
        this.resigned = saved.resigned;
        this.libs = !!saved.libs;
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
    this.ai = kind === 'ai' ? new GoAIClient() : null;
    this.screen = new GameScreen({ onPlay: (i) => this.play(i), onBack: () => nav('/go'), nav, size: this.cfg.size });
    this.el = this.screen.el;
    this.el.classList.add('go');
    if (!restored) this.save();
    this.render();
    void this.maybeThink();
  }

  private computeResult(): GameResult | null {
    if (this.resigned) return { winner: (3 - this.resigned) as Color, reason: 'resign' };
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
      id: this.id,
      startedAt: this.startedAt,
      endedAt: this.endedAt || undefined,
    };
    writeJSON(gameKey(this.kind), data);
  }

  private get toMove(): Color {
    return this.tl.last.toMove;
  }

  private get aiColor(): Color {
    return (3 - this.human) as Color;
  }

  private canPlayNow(): boolean {
    if (this.result || this.thinking) return false;
    return this.kind === 'local' || this.toMove === this.human;
  }

  private play(idx: number): void {
    if (!this.canPlayNow() || !isLegal(this.tl.last, idx)) return;
    this.push(idx);
    void this.maybeThink();
  }

  private push(idx: number): void {
    this.moves.push(idx);
    this.tl.setMoves(this.moves);
    this.result = this.computeResult();
    if (this.result) this.finish();
    this.save();
    this.render();
  }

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
      me: this.kind === 'ai' ? this.human : undefined,
      level: this.kind === 'ai' ? this.level : undefined,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
    });
  }

  private async maybeThink(): Promise<void> {
    if (!this.ai || this.result || this.disposed || this.toMove !== this.aiColor) return;
    const my = ++this.token;
    this.thinking = true;
    this.render();
    const t0 = performance.now();
    const res = await this.ai.ask(this.moves, this.cfg.size, this.cfg.target, this.level);
    if (my !== this.token || this.disposed || res.cancelled) return;
    // 算得太快也稍等一下，像在思考
    const wait = 450 - (performance.now() - t0);
    if (wait > 0) await delay(wait);
    if (my !== this.token || this.disposed) return;
    this.thinking = false;
    if (res.move >= 0 && isLegal(this.tl.last, res.move)) this.push(res.move);
    else this.render();
  }

  private stopThinking(): void {
    this.token++;
    this.ai?.cancel();
    this.thinking = false;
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

  private resultSub(r: GameResult): string {
    const how =
      r.reason === 'resign'
        ? this.kind === 'ai'
          ? this.resigned === this.human
            ? t('youResigned')
            : t('resign')
          : `${this.resigned === BLACK ? t('blackStones') : t('whiteStones')} ${t('resign')}`
        : r.reason === 'capture'
          ? t('goByCapture', { n: this.cfg.target })
          : t('goNoMoves');
    const cap = this.tl.last.captures;
    return [how, `${t('blackStones')} ${cap[BLACK]} : ${cap[WHITE]} ${t('whiteStones')}`, t('movesCount', { n: this.moves.length }), this.endedAt ? t('timeUsed', { t: durationText(this.endedAt - this.startedAt) }) : '']
      .filter(Boolean)
      .join(' · ');
  }

  private tally(c: Color): PlayerLine['tally'] {
    const n = this.tl.last.captures[c];
    return { n: Math.min(n, this.cfg.target), of: this.cfg.target, stone: (3 - c) as Color, near: !this.result && this.cfg.target - n === 1 };
  }

  private render(): void {
    const r = this.result;
    const turn = this.toMove;
    const s = this.tl.last;
    const ai = this.kind === 'ai';
    const actions: ActionDef[] = [
      { id: 'undo', label: t('undo'), icon: 'undo', onClick: () => this.undo(), disabled: !this.canUndo() },
      { id: 'libs', label: t('seeLibs'), icon: 'libs', onClick: () => this.toggleLibs(), pressed: this.libs },
      { id: 'resign', label: t('resign'), icon: 'resign', onClick: () => this.resign() },
      { id: 'new', label: t('newGame'), icon: 'newGame', onClick: () => this.askNewGame() },
    ];
    let resultText: string | undefined;
    if (r) {
      resultText =
        r.winner === 0 ? t('draw') : ai ? (r.winner === this.human ? t('youWin') : t('youLose')) : r.winner === BLACK ? t('blackWins') : t('whiteWins');
    }
    const fin = finishedGameActions(this.id, () => this.el, this.nav);
    const me = settings().nickname ?? t('you');
    const sideSub = (c: Color) => (c === BLACK ? t('playsBlack') : t('playsWhite'));
    const lastAI = ai ? [...this.moves].reverse().find((_, k) => (this.moves.length - 1 - k) % 2 === (this.aiColor === BLACK ? 0 : 1)) : undefined;
    const top: PlayerLine = ai
      ? {
          label: `${t('computer')} · ${goLevelName(this.level)}`,
          avatar: t('computerAvatar'),
          color: this.aiColor,
          thinking: this.thinking,
          sub: this.thinking ? t('thinking') : lastAI !== undefined && !r ? t('lastPlayed', { c: coordName(lastAI, this.cfg.size) }) : sideSub(this.aiColor),
          active: !r && turn === this.aiColor,
          tally: this.tally(this.aiColor),
        }
      : { label: t('whitePlayer'), color: WHITE, sub: !r && turn === WHITE ? t('whiteToMove') : sideSub(WHITE), active: !r && turn === WHITE, tally: this.tally(WHITE) };
    const bottom: PlayerLine = ai
      ? {
          label: me,
          avatar: me[0],
          color: this.human,
          sub: !r && turn === this.human && !this.thinking ? t('yourTurn') : `${sideSub(this.human)} · ${t('moveNo', { n: this.moves.length + (r ? 0 : 1) })}`,
          active: !r && turn === this.human,
          mine: true,
          tally: this.tally(this.human),
        }
      : { label: t('blackPlayer'), color: BLACK, sub: !r && turn === BLACK ? t('blackToMove') : sideSub(BLACK), active: !r && turn === BLACK, tally: this.tally(BLACK) };
    const vm: GameViewModel = {
      title: ai ? `${t('goTitle')} · ${goLevelName(this.level)}` : `${t('goTitle')} · ${t('playLocal')}`,
      subtitle: goSubtitle(this.cfg.size, this.cfg.target),
      docTitle: `${ai ? `${t('goTitle')} · ${goLevelName(this.level)}` : `${t('goTitle')} · ${t('playLocal')}`} · ${t('gameGo')}`,
      moves: this.moves,
      result: r,
      resultText,
      resultSub: r ? this.resultSub(r) : undefined,
      perspective: ai ? this.human : undefined,
      canPlay: this.canPlayNow(),
      turnColor: turn,
      top,
      bottom,
      actions: r ? [] : actions,
      endActions: [
        { id: 'again', label: t('rematch'), primary: true, onClick: () => this.newGame() },
        fin.share,
        ...(r?.reason === 'resign' ? [] : [{ id: 'undo', label: t('undo'), onClick: () => this.undo() }]),
      ],
      positionAt: (n) => this.tl.position(n, this.libs),
      ghostHint: (idx) => ghostHint(s, idx, this.cfg.target),
      stamp: s.lastTaken.length ? { key: this.moves.length, text: takeStampText(s.lastTaken.length) } : null,
    };
    this.screen.render(vm);
  }

  dispose(): void {
    this.disposed = true;
    this.token++;
    this.ai?.dispose();
    this.screen.dispose();
  }
}
