// 棋谱回放：从对局记录里打开一盘，逐手看。

import { t } from '../i18n.ts';
import { BLACK, WHITE } from '../game/rules.ts';
import { GameScreen, type ActionDef } from '../ui/game-screen.ts';
import { recordRuleText, recordTitle } from '../ui/records.ts';
import { getRecord, removeRecord, type GameRecord } from '../store/records.ts';
import { settings } from '../store/settings.ts';
import { startNewAIGame } from './ai-mode.ts';
import { durationText, endHowText, whenText } from './format.ts';
import { takeOpened } from '../ui/scroll.ts';
import type { Navigate, Screen } from './types.ts';
import { finishedGameActions } from './game-source.ts';
import { goReplayPosition, goSubtitle } from '../go/view.ts';
import { startNewGoGame, loadGoSettings } from '../go/go-mode.ts';
import { isFullLevel } from '../go/katago/engine.ts';

export class ReplayMode implements Screen {
  readonly back = '/records';
  readonly quiet = true;
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private readonly rec: GameRecord | null;

  constructor(
    private readonly nav: Navigate,
    id: string,
  ) {
    this.rec = getRecord(id);
    const size = this.rec?.game === 'go' ? this.rec.go?.size : undefined;
    this.screen = new GameScreen({ onPlay: () => undefined, onBack: () => nav('/records'), nav, tab: 'records', size });
    this.el = this.screen.el;
    this.render();
    // 从群山里点开的：直接停在那座山上，看棋盘再点一下
    const from = takeOpened(id);
    if (from && this.rec?.result.line) {
      this.el.classList.add('finishing');
      queueMicrotask(() => this.screen.openFinale(from));
    }
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const r = this.rec;
    if (!r) {
      this.screen.render({
        title: t('tabRecords'),
        moves: [],
        result: null,
        canPlay: false,
        turnColor: BLACK,
        top: { label: '', color: WHITE },
        bottom: { label: '', color: BLACK },
        actions: [],
        notice: { lost: true, text: t('recordMissing'), error: t('errBrushGone'), actions: [{ id: 'back', label: t('tabRecords'), primary: true, onClick: () => this.nav('/records') }] },
      });
      return;
    }
    const me = settings().nickname ?? t('you');
    const other = r.mode === 'ai' ? recordTitle(r) : r.mode === 'online' ? (r.opponent ?? t('friend')) : '';
    const side = (c: number) => (c === BLACK ? t('playsBlack') : t('playsWhite'));
    const line = (c: 1 | 2) => {
      if (r.me === undefined) return { label: c === BLACK ? t('blackPlayer') : t('whitePlayer'), avatar: c === BLACK ? '黑' : '白', color: c, sub: side(c) };
      const isMe = r.me === c;
      const label = isMe ? me : other;
      return { label, avatar: r.mode === 'ai' && !isMe ? t('computerAvatar') : [...label][0], color: c, sub: side(c) };
    };
    const myColor = r.me ?? BLACK;
    const opp: 1 | 2 = myColor === BLACK ? WHITE : BLACK;
    const res = r.result;
    let text: string;
    if (res.winner === 0) text = t('draw');
    else if (r.me === undefined) text = res.winner === BLACK ? t('blackWins') : t('whiteWins');
    else text = res.winner === r.me ? t('youWin') : t('youLose');
    const go = r.game === 'go' ? r.go : undefined;
    const how = endHowText(res, go?.target);
    const fin = finishedGameActions(r.id, () => this.el, this.nav);
    // 吃子围棋没有复盘分析
    const end: ActionDef[] = go && go.target !== 0 ? [] : [fin.analysis];
    if (r.mode === 'ai' && go) {
      end.push({
        id: 'again',
        label: t('playAgainLevel'),
        primary: go.target !== 0,
        onClick: () => {
          const full = go.target === 0;
          const st = loadGoSettings();
          if (full) startNewGoGame('ai', { ...st, fullSize: go.size, fullLevel: isFullLevel(r.level) ? r.level : 2 }, true);
          else startNewGoGame('ai', { ...st, ...go, level: r.level === 2 || r.level === 3 ? r.level : 1 }, false);
          this.nav(full ? '/go/full/ai' : '/go/ai');
        },
      });
    } else if (r.mode === 'ai') {
      end.push({
        id: 'again',
        label: t('playAgainLevel'),
        onClick: () => {
          startNewAIGame({ level: r.level ?? 2, color: r.me === WHITE ? 'white' : 'black', rule: r.rule ?? 'free' });
          this.nav('/ai');
        },
      });
    }
    end.push(fin.share, {
      id: 'delete',
      label: t('deleteRecord'),
      onClick: () =>
        this.screen.ask(t('confirmDelete'), t('deleteRecord'), () => {
          removeRecord(r.id);
          this.nav('/records');
        }),
    });
    this.screen.render({
      title: `${t('tabRecords')} · ${recordTitle(r)}`,
      subtitle: go ? goSubtitle(go.size, go.target) : recordRuleText(r) || undefined,
      positionAt: go ? goReplayPosition(r.moves, go.size, r.dead) : undefined,
      docTitle: go ? `${t('tabRecords')} · ${recordTitle(r)} · ${t('gameGo')}` : undefined,
      moves: r.moves,
      result: res,
      resultText: text,
      resultSub: [how, t('movesCount', { n: r.moves.length }), t('timeUsed', { t: durationText(r.endedAt - r.startedAt) }), whenText(r.endedAt)].join(' · '),
      perspective: r.me,
      canPlay: false,
      turnColor: BLACK,
      top: line(opp),
      bottom: line(myColor),
      actions: [],
      endActions: end,
      replay: true,
    });
  }

  dispose(): void {
    this.screen.dispose();
  }
}
