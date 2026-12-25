// 输给电脑以后的一张小卡片：在后台把这盘棋看一遍，指出转折点，可以从那一手重新下。
// 卡片自己更新内容，不重画整个对局页（终局的盖章动画正在演）。

import { t } from '../i18n.ts';
import { coordName, type Color, type Rule } from '../game/rules.ts';
import type { AnalysisMessage, AnalysisRequest } from '../ai/analysis-worker.ts';
import type { GameAnalysis } from '../ai/analysis.ts';
import { cachedAnalysis, saveAnalysis } from '../store/analysis-cache.ts';
import { cachedGoAnalysis, noteFor, saveGoAnalysis, type GoAnalysis } from '../go/analysis.ts';
import { KataClient } from '../go/katago/client.ts';
import type { GoStep } from '../go/katago/engine.ts';
import { PASS } from '../go/rules.ts';
import { listRecords } from '../store/records.ts';
import type { BoardNote } from '../ui/board.ts';
import { h } from '../ui/dom.ts';
import { captureTurning, levelStat, turningFromNotes, type AIGame, type Turning } from './turning.ts';

/** 太短的棋没什么可看 */
const MIN_MOVES = 6;

const pct = (p: number) => `${Math.round(p * 100)}%`;

export interface CoachHooks {
  /** 棋盘跳到第 n 手 */
  show: (n: number) => void;
  /** 从第 n 手（从 0 开始）重新下，was 是上次下的点 */
  retry: (n: number, was: number) => void;
}

export class Coach {
  private readonly el = h('section', { class: 'card coach', 'aria-live': 'polite' });
  private key = '';
  private game: AIGame = 'gomoku';
  private moves: number[] = [];
  private size = 15;
  private rule: Rule = 'free';
  private turning: Turning | null = null;
  private status: 'busy' | 'done' | 'failed' = 'busy';
  private seen = 0;
  private worker: Worker | null = null;
  private kata: KataClient | null = null;

  constructor(private readonly hooks: CoachHooks) {}

  /** 这盘输了就给出卡片（第一次调用时开始看棋）；棋太短、看不了就没有 */
  card(game: AIGame, moves: readonly number[], size: number, me: Color, rule: Rule = 'free'): HTMLElement | null {
    if (moves.length < MIN_MOVES) return null;
    const key = `${game}:${rule}:${size}:${me}:${moves.join('.')}`;
    if (key !== this.key) {
      this.stop();
      this.key = key;
      this.game = game;
      this.moves = [...moves];
      this.size = size;
      this.rule = rule;
      this.start(me);
    }
    this.paint();
    return this.status === 'failed' ? null : this.el;
  }

  /** 回看到转折点那一手时，棋盘上标出它和更好的点 */
  notesAt(n: number): BoardNote[] | null {
    const x = this.turning;
    if (!x || n !== x.n + 1) return null;
    const out: BoardNote[] = [];
    if (this.moves[x.n] >= 0) out.push({ idx: this.moves[x.n], kind: 'bad', label: t('markBad') });
    if (x.best >= 0) out.push({ idx: x.best, kind: 'ring', label: t('markBest') });
    return out;
  }

  /** 换一盘、悔棋、离开页面：停下 */
  stop(): void {
    this.worker?.terminate();
    this.worker = null;
    this.kata?.dispose();
    this.kata = null;
    this.key = '';
    this.turning = null;
    this.status = 'busy';
    this.seen = 0;
  }

  private start(me: Color): void {
    if (this.game === 'capture') this.finish(captureTurning(this.moves, this.size, me));
    else if (this.game === 'gomoku') this.startGomoku(me);
    else this.startFull(me);
  }

  private finish(x: Turning | null): void {
    this.turning = x;
    this.status = 'done';
    this.paint();
  }

  private fail(): void {
    this.status = 'failed';
    this.el.remove();
  }

  private startGomoku(me: Color): void {
    const cached = cachedAnalysis(this.moves, this.rule);
    if (cached) return this.finish(turningFromNotes(cached.notes, me));
    const a: GameAnalysis = { v: 1, start: 0.5, notes: [] };
    const w = new Worker(new URL('../ai/analysis-worker.ts', import.meta.url), { type: 'module' });
    this.worker = w;
    w.onerror = () => this.fail();
    w.onmessage = (e: MessageEvent<AnalysisMessage>) => {
      if (this.worker !== w) return;
      const m = e.data;
      if (m.type === 'note') {
        a.start = m.start;
        a.notes[m.note.n] = m.note;
        this.seen++;
        this.paint();
        return;
      }
      w.terminate();
      this.worker = null;
      saveAnalysis(this.moves, a, this.rule);
      this.finish(turningFromNotes(a.notes, me));
    };
    w.postMessage({ moves: this.moves, rule: this.rule } satisfies AnalysisRequest);
  }

  private startFull(me: Color): void {
    const cached = cachedGoAnalysis(this.moves, this.size);
    if (cached) return this.finish(turningFromNotes(cached.notes, me));
    const kata = new KataClient();
    this.kata = kata;
    const steps: GoStep[] = [];
    kata
      .analyze(this.moves, this.size, 0, (st) => {
        if (this.kata !== kata) return;
        steps[st.k] = st;
        this.seen = Math.max(0, steps.length - 1);
        this.paint();
      })
      .then(() => {
        if (this.kata !== kata) return;
        this.kata = null;
        kata.dispose();
        if (steps.length !== this.moves.length + 1) return this.fail();
        const a: GoAnalysis = {
          v: 1,
          size: this.size,
          start: steps[0].black,
          startLead: steps[0].blackLead,
          notes: this.moves.map((_, n) => noteFor(this.moves, n, steps[n], steps[n + 1], this.size)),
        };
        saveGoAnalysis(this.moves, a);
        this.finish(turningFromNotes(a.notes, me));
      })
      .catch(() => {
        if (this.kata === kata) this.fail();
      });
  }

  private point(m: number): string {
    return m === PASS ? t('goPass') : coordName(m, this.size);
  }

  private text(x: Turning): string {
    const best = x.best === -2 ? '' : this.point(x.best);
    const k = x.stones ?? 0;
    if (x.kind === 'selfAtari') return t('coachSelfAtari', { k });
    if (x.kind === 'unsaved') return t('coachUnsaved', { k, best });
    if (x.kind === 'late') return t('coachLate', { k });
    if (x.why === 'noBlockFive') return t('coachBlockFive', { best });
    if (x.why === 'noBlockThree') return t('coachBlockThree', { best });
    if (x.why === 'missFive' || x.why === 'missOpenFour' || x.why === 'miss43' || x.why === 'missVcf') return t('coachMissWin', { best });
    return t('coachSlip', { a: pct(x.before ?? 0), b: pct(x.after ?? 0), best });
  }

  private paint(): void {
    const total = this.moves.length;
    if (this.status === 'busy') {
      this.el.replaceChildren(
        h('p', { class: 'coach-title', text: t('coachBusy') }),
        h('p', { text: t('coachBusySub') }),
        h('div', { class: 'an-progress' }, h('span', { style: `width:${(this.seen / Math.max(1, total)) * 100}%` })),
      );
      return;
    }
    const x = this.turning;
    if (!x) {
      this.el.replaceChildren(h('p', { class: 'coach-title', text: t('coachNone') }), h('p', { text: t(this.game === 'capture' ? 'coachNoneCapture' : 'coachNoneSub') }));
      return;
    }
    const btn = (id: string, cls: string, label: string, onClick: () => void) => h('button', { type: 'button', class: `btn ${cls}`, 'data-action': id, text: label, on: { click: onClick } });
    this.el.replaceChildren(
      h('p', { class: 'coach-title', text: t('coachTitle', { n: x.n + 1 }) }),
      h('p', { text: this.text(x) }),
      h(
        'div',
        { class: 'btn-row' },
        btn('coach-look', 'line-btn', t('coachLook'), () => this.hooks.show(x.n + 1)),
        btn('coach-retry', 'line-btn', t('coachRetry'), () => this.hooks.retry(x.n, this.moves[x.n])),
      ),
    );
  }
}

/** 从中间重下的一盘：从第几手开始、上次那手下在哪（悔棋接着下的没有这两样） */
export interface Retry {
  n: number;
  was: number | null;
}

export function retryNotice(r: Retry | null, count: number, size: number): string | null {
  if (!r || r.was === null || r.n !== count) return null;
  return t('retryNotice', { n: r.n + 1, c: r.was === PASS ? t('goPass') : coordName(r.was, size) });
}

/** 终局那一行战绩："对初级 3 胜 5 负 · 连胜 3 盘，可以升一档了" */
export function recordLine(game: AIGame, level: number, max: number, name: string, retry: boolean): string {
  if (retry) return t('recRetry');
  const s = levelStat(listRecords(), game, level);
  const parts = [t('recVs', { l: name, w: s.w, x: s.l }) + (s.d ? t('recDraws', { d: s.d }) : '')];
  if (s.streak >= 3) parts.push(t(level < max ? 'recUp' : 'recStreak', { n: s.streak }));
  else if (s.streak <= -3 && level > 1) parts.push(t('recDown', { n: -s.streak }));
  return parts.join(' · ');
}

/** 终局按钮：赢了升一档，输了降一档；到头了就没有 */
export function levelStep(won: boolean, lost: boolean, level: number, max: number): number | null {
  if (won && level < max) return level + 1;
  if (lost && level > 1) return level - 1;
  return null;
}

