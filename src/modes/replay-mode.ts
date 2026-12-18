// 棋谱回放：从对局记录里打开一盘，逐手看。

import { t } from '../i18n.ts';
import { BLACK, WHITE } from '../game/rules.ts';
import { GameScreen, type ActionDef } from '../ui/game-screen.ts';
import { recordTitle } from '../ui/records.ts';
import { getRecord, removeRecord, type GameRecord } from '../store/records.ts';
import { settings } from '../store/settings.ts';
import { startNewAIGame } from './ai-mode.ts';
import { durationText, whenText } from './format.ts';
import type { Navigate, Screen } from './types.ts';

export class ReplayMode implements Screen {
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private readonly rec: GameRecord | null;

  constructor(
    private readonly nav: Navigate,
    id: string,
  ) {
    this.screen = new GameScreen({ onPlay: () => undefined, onBack: () => nav('/records'), nav });
    this.el = this.screen.el;
    this.rec = getRecord(id);
    this.render();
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
        notice: { text: t('recordMissing'), actions: [{ id: 'back', label: t('tabRecords'), primary: true, onClick: () => this.nav('/records') }] },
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
    const how = res.reason === 'five' ? t('byFive') : res.reason === 'resign' ? t('resigned') : t('boardFull');
    const end: ActionDef[] = [];
    if (r.mode === 'ai') {
      end.push({
        id: 'again',
        label: t('playAgainLevel'),
        primary: true,
        onClick: () => {
          startNewAIGame({ level: r.level ?? 2, color: r.me === WHITE ? 'white' : 'black' });
          this.nav('/ai');
        },
      });
    }
    end.push(
      { id: 'records', label: t('tabRecords'), primary: end.length === 0, onClick: () => this.nav('/records') },
      {
        id: 'delete',
        label: t('deleteRecord'),
        onClick: () =>
          this.screen.ask(t('confirmDelete'), t('deleteRecord'), () => {
            removeRecord(r.id);
            this.nav('/records');
          }),
      },
    );
    this.screen.render({
      title: `${t('tabRecords')} · ${recordTitle(r)}`,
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
