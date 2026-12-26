// 五子棋的复盘分析：在后台线程里一手一手算，曲线边算边长出来；算完存在本机。页面骨架在 review.ts。

import { stonesFromMoves, type BoardNote } from './board.ts';
import { BOTH, ReviewScreen } from './review.ts';
import { t } from '../i18n.ts';
import { BLACK, SIZE, colorOfMove, coordName, fiveThrough, forbiddenPoints, legalFor, replay, type Replay } from '../game/rules.ts';
import { tally, type GameAnalysis, type MoveNote, type NoteTag } from '../ai/analysis.ts';
import type { AnalysisMessage, AnalysisRequest } from '../ai/analysis-worker.ts';
import { cachedAnalysis, saveAnalysis } from '../store/analysis-cache.ts';
import { sideName, type GameSource } from '../modes/game-source.ts';
import type { Navigate } from '../modes/types.ts';

export class AnalysisScreen extends ReviewScreen<MoveNote> {
  private readonly analysis: GameAnalysis;
  private worker: Worker | null = null;
  private failed = false;

  constructor(nav: Navigate, src: GameSource) {
    super(nav, src, SIZE);
    const cached = cachedAnalysis(src.moves, src.rule);
    this.analysis = cached ?? { v: 1, start: 0.5, notes: [] };
    this.done = !!cached;
    this.jumpToFirstBad();
    if (!this.done) this.start();
    this.render();
  }

  private start(): void {
    this.failed = false;
    const w = new Worker(new URL('../ai/analysis-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<AnalysisMessage>) => {
      const m = e.data;
      if (m.type === 'note') {
        this.analysis.start = m.start;
        this.analysis.notes[m.note.n] = m.note;
        this.jumpToFirstBad();
      } else {
        this.done = true;
        saveAnalysis(this.src.moves, this.analysis, this.src.rule);
        this.stop();
      }
      this.render();
    };
    w.onerror = () => {
      this.stop();
      this.failed = true;
      this.render();
    };
    const req: AnalysisRequest = { moves: [...this.src.moves], rule: this.src.rule, openEnd: this.src.openEnd };
    w.postMessage(req);
    this.worker = w;
  }

  protected stop(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  protected get notes(): readonly MoveNote[] {
    return this.analysis.notes;
  }

  protected get startRate(): number | undefined {
    return this.done || this.analysis.notes.length ? this.analysis.start : undefined;
  }

  protected docTitle(): string {
    return `${t('analysis')} · ${t('siteName')}`;
  }

  /** at 的局面加上试下的子 */
  private position(trial: readonly number[]): Replay & { moves: number[] } {
    const moves = [...this.src.moves.slice(0, this.at), ...trial];
    try {
      return { moves, ...replay(moves, SIZE, this.src.rule) };
    } catch {
      return { moves, board: stonesFromMoves(moves, moves.length, SIZE), result: null };
    }
  }

  protected canTry(idx: number): boolean {
    const { moves, board, result } = this.position(this.trial ?? []);
    return !result && legalFor(board, idx, colorOfMove(moves.length), this.src.rule);
  }

  protected whyNot(): string {
    return t('banNope');
  }

  protected drawTrial(trial: readonly number[]): void {
    const { moves, board, result } = this.position(trial);
    const turn = result ? null : colorOfMove(moves.length);
    this.board.update({
      stones: board,
      last: moves[moves.length - 1] ?? -1,
      winLine: result?.reason === 'five' ? result.line : null,
      numbers: this.trialNumbers(trial, board),
      turn,
      banned: turn === BLACK && this.src.rule === 'renju' ? forbiddenPoints(board) : undefined,
    });
  }

  protected drawGame(notes: BoardNote[]): void {
    const stones = stonesFromMoves(this.src.moves, this.at, SIZE);
    const last = this.at > 0 ? this.src.moves[this.at - 1] : -1;
    const win = this.at === this.total && last >= 0 ? fiveThrough(stones, last, SIZE, this.src.rule) : null;
    this.board.update({ stones, last, winLine: win, numbers: null, notes, turn: null });
  }

  protected occupied(idx: number): boolean {
    return this.src.moves.indexOf(idx) >= 0 && this.src.moves.indexOf(idx) < this.at;
  }

  protected tagText(tag: Exclude<NoteTag, ''>): string {
    return t(({ good: 'tagGood', dubious: 'tagDubious', bad: 'tagBad', miss: 'tagMiss' } as const)[tag]);
  }

  protected badMark(): string {
    return t('markBad');
  }

  protected explain(nt: MoveNote, played: number): string {
    if (this.at === this.total && this.src.result?.reason === 'five') return t('whyEnd');
    return explain(nt, played);
  }

  protected startText(): string {
    return t('analysisStart');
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
    return {
      tallies: BOTH.map((c) => {
        const k = tally(this.analysis, c);
        return t('analysisSummary', { side: sideName(this.src, c), good: k.good, dubious: k.dubious, bad: k.bad }) + (k.miss ? t('analysisMissed', { miss: k.miss }) : '');
      }),
      keys: this.analysis.notes.filter((nt) => nt.tag && nt.tag !== 'dubious').slice(0, 10),
      note: t('analysisNote'),
    };
  }

  protected tryDisabled(): boolean {
    return this.at === this.total && this.src.result?.reason === 'five';
  }
}

/** 点评文字：推荐点用朱砂色标出 */
function explain(nt: MoveNote, played: number): string {
  const best = nt.best >= 0 ? `«${coordName(nt.best)}»` : '';
  switch (nt.why) {
    case 'missFive':
      return t('whyMissFive', { best });
    case 'missOpenFour':
      return t('whyMissOpenFour', { best });
    case 'miss43':
      return t('whyMiss43', { best });
    case 'missVcf':
      return t('whyMissVcf', { best });
    case 'noBlockFive':
      return t('whyNoBlockFive', { best });
    case 'noBlockThree':
      return t('whyNoBlockThree', { best });
    case 'better':
      return t('whyBetter', { best });
    case 'startVcf':
      return t('whyStartVcf');
    case 'onlyMove':
      return t('whyOnlyMove');
    default:
      return nt.best === played || nt.best < 0 ? t('whySame') : t('whyFine', { best });
  }
}
