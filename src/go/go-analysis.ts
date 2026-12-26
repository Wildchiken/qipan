// 完整围棋的复盘分析：用 KataGo 给每个局面估一次胜率、目差和首选点，边算边画；算完存在本机。
// 页面骨架在 ui/review.ts，和五子棋的复盘共用。

import { goWhy } from '../ui/nope.ts';
import type { BoardNote } from '../ui/board.ts';
import { BOTH, ReviewScreen } from '../ui/review.ts';
import { t } from '../i18n.ts';
import { sideName, type GameSource } from '../modes/game-source.ts';
import type { Navigate } from '../modes/types.ts';
import { KataClient } from './katago/client.ts';
import type { GoStep } from './katago/engine.ts';
import { PASS, cloneGo, isLegal, playGo, type GoState } from './rules.ts';
import { GoTimeline, goReplayPosition, leadText } from './view.ts';
import { cachedGoAnalysis, noteFor, saveGoAnalysis, tallyGo, type GoAnalysis, type GoNote, type GoTag } from './analysis.ts';

export class GoAnalysisScreen extends ReviewScreen<GoNote> {
  private readonly tl: GoTimeline;
  private readonly posAt: ReturnType<typeof goReplayPosition>;
  private readonly analysis: GoAnalysis;
  private steps: GoStep[] = [];
  private kata: KataClient | null = null;
  /** 第一次要下载模型：下载进度，0…1；null 表示不在下载 */
  private loading: number | null = null;
  private failed = false;

  constructor(nav: Navigate, src: GameSource) {
    super(nav, src, src.go?.size ?? 19);
    this.tl = new GoTimeline(this.size);
    this.tl.setMoves(src.moves);
    this.posAt = goReplayPosition(src.moves, this.size, src.dead);
    const cached = cachedGoAnalysis(src.moves, this.size);
    this.analysis = cached ?? { v: 1, size: this.size, start: 0.5, startLead: 0, notes: [] };
    this.done = !!cached;
    this.jumpToFirstBad();
    if (!this.done) this.start();
    this.render();
  }

  private start(): void {
    this.stop();
    const kata = new KataClient();
    this.kata = kata;
    this.failed = false;
    this.steps = [];
    const settle = (ok: boolean) => {
      if (this.kata !== kata) return;
      this.loading = null;
      this.failed = !ok;
      if (ok && this.count === this.total) {
        this.done = true;
        saveGoAnalysis(this.src.moves, this.analysis);
      }
      this.stop();
      this.render();
    };
    kata
      .analyze(
        this.src.moves,
        this.size,
        0,
        (st) => this.onStep(st),
        (loaded, total) => {
          this.loading = Math.min(1, loaded / total);
          this.render();
        },
      )
      .then(
        () => settle(true),
        () => settle(false),
      );
  }

  private onStep(st: GoStep): void {
    this.loading = null;
    this.steps[st.k] = st;
    if (st.k === 0) {
      this.analysis.start = st.black;
      this.analysis.startLead = st.blackLead;
    } else {
      const prev = this.steps[st.k - 1];
      if (prev) this.analysis.notes[st.k - 1] = noteFor(this.src.moves, st.k - 1, prev, st, this.size);
    }
    this.jumpToFirstBad();
    this.render();
  }

  protected stop(): void {
    this.kata?.dispose();
    this.kata = null;
  }

  protected get notes(): readonly GoNote[] {
    return this.analysis.notes;
  }

  protected get startRate(): number | undefined {
    return this.done || this.steps[0] ? this.analysis.start : undefined;
  }

  protected docTitle(): string {
    return `${t('analysis')} · ${t('gameGo')} · ${t('siteName')}`;
  }

  /** 试下的局面：at 的局面上再摆 trial */
  private trialState(trial: readonly number[]): GoState {
    const st = cloneGo(this.tl.at(this.at));
    for (const m of trial) playGo(st, m);
    return st;
  }

  protected canTry(idx: number): boolean {
    return isLegal(this.trialState(this.trial ?? []), idx);
  }

  protected whyNot(idx: number): string {
    return goWhy(this.trialState(this.trial ?? []), idx);
  }

  protected drawTrial(trial: readonly number[]): void {
    const st = this.trialState(trial);
    const illegal: number[] = [];
    for (let i = 0; i < st.board.length; i++) if (!st.board[i] && !isLegal(st, i)) illegal.push(i);
    const last = trial[trial.length - 1] ?? -1;
    this.board.update({ stones: st.board, last, numbers: this.trialNumbers(trial, st.board), turn: st.toMove, illegal, fresh: last });
  }

  protected drawGame(notes: BoardNote[]): void {
    const pos = this.posAt(this.at);
    this.board.update({
      stones: pos.stones,
      last: this.at > 0 ? this.src.moves[this.at - 1] : -1,
      numbers: null,
      notes,
      turn: null,
      taken: pos.taken ?? null,
      fresh: -1,
      territory: pos.territory ?? null,
      dead: pos.dead ?? null,
    });
  }

  protected occupied(idx: number): boolean {
    return this.tl.at(this.at).board[idx] !== 0;
  }

  protected tagText(tag: Exclude<GoTag, ''>): string {
    return t(({ good: 'tagGood', dubious: 'tagDubious', bad: 'goTagBad' } as const)[tag]);
  }

  protected badMark(): string {
    return t('goMarkBad');
  }

  protected explain(nt: GoNote, played: number): string {
    const best = `«${this.name(nt.best)}»`;
    const slip = nt.tag === 'bad' || nt.tag === 'dubious';
    if (played === PASS && nt.best !== PASS && slip) return t('goAnPassEarly', { best });
    if (slip) return t(nt.tag === 'bad' ? 'goAnBad' : 'goAnDubious', { best });
    if (nt.tag === 'good') return t('goAnGood');
    return nt.best === played ? t('whySame') : t('whyFine', { best });
  }

  protected footnote(nt: GoNote): string {
    return leadText(nt.blackLead);
  }

  protected progressText(): string {
    if (this.failed) return t('kataFailed');
    if (this.loading !== null) return t('kataLoading', { p: Math.round(this.loading * 100) });
    return super.progressText();
  }

  protected startText(): string {
    return this.loading !== null ? t('goAnLoading', { p: Math.round(this.loading * 100) }) : t('goAnStart');
  }

  protected failure() {
    return this.failed
      ? {
          text: t('goAnFailed'),
          retry: () => {
            this.start();
            this.render();
          },
        }
      : null;
  }

  protected summary() {
    // 关键几手：恶手按胜率掉得多的排在前面，再加上好棋
    const bad = this.analysis.notes.filter((nt) => nt.tag === 'bad').sort((a, b) => b.before - b.after - (a.before - a.after)).slice(0, 7);
    const good = this.analysis.notes.filter((nt) => nt.tag === 'good').slice(0, 10 - bad.length);
    return {
      tallies: BOTH.map((c) => {
        const k = tallyGo(this.analysis, c);
        return t('goAnSummary', { side: sideName(this.src, c), good: k.good, dubious: k.dubious, bad: k.bad });
      }),
      keys: [...bad, ...good].sort((a, b) => a.n - b.n),
      note: t('goAnNote'),
    };
  }
}
