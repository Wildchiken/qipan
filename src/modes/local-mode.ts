// 同屏双人：一台设备轮流下，对局存在本机。

import { t } from '../i18n.ts';
import { BLACK, WHITE, canPlay, colorOfMove, replay, type GameResult } from '../game/rules.ts';
import { GameScreen, type GameViewModel } from '../ui/game-screen.ts';
import { readJSON, removeKey, writeJSON, type Navigate, type Screen } from './types.ts';
import { newRecordId, saveRecord } from '../store/records.ts';
import { finishedGameActions } from './game-source.ts';
import { durationText } from './format.ts';

const GAME_KEY = 'qipan.local.game';

export function startNewLocalGame(): void {
  removeKey(GAME_KEY);
}

export class LocalMode implements Screen {
  readonly back = '/';
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private moves: number[] = [];
  private result: GameResult | null = null;
  private id = newRecordId();
  private startedAt = Date.now();
  private endedAt = 0;

  private readonly nav: Navigate;

  constructor(nav: Navigate) {
    this.nav = nav;
    this.screen = new GameScreen({ onPlay: (i) => this.play(i), onBack: () => nav('/'), nav });
    this.el = this.screen.el;
    const saved = readJSON<{ moves: number[]; id?: string; startedAt?: number; endedAt?: number }>(GAME_KEY);
    if (saved?.moves) {
      try {
        this.result = replay(saved.moves).result;
        this.moves = [...saved.moves];
        if (saved.id) this.id = saved.id;
        if (saved.startedAt) this.startedAt = saved.startedAt;
        this.endedAt = saved.endedAt ?? 0;
      } catch {
        this.moves = [];
      }
    }
    this.render();
  }

  private play(idx: number): void {
    if (this.result || !canPlay(replay(this.moves).board, idx)) return;
    this.moves.push(idx);
    this.settle();
  }

  private undo(): void {
    if (!this.moves.length) return;
    this.moves.pop();
    this.settle();
  }

  private newGame(): void {
    this.moves = [];
    this.id = newRecordId();
    this.startedAt = Date.now();
    this.endedAt = 0;
    this.settle();
  }

  private askNewGame(): void {
    if (this.result || !this.moves.length) this.newGame();
    else this.screen.ask(t('confirmNewGame'), t('newGame'), () => this.newGame());
  }

  private settle(): void {
    this.result = replay(this.moves).result;
    if (this.result) {
      this.endedAt = Date.now();
      saveRecord({ id: this.id, mode: 'local', moves: [...this.moves], result: this.result, startedAt: this.startedAt, endedAt: this.endedAt });
    }
    writeJSON(GAME_KEY, { moves: this.moves, id: this.id, startedAt: this.startedAt, endedAt: this.endedAt || undefined });
    this.render();
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const r = this.result;
    const turn = colorOfMove(this.moves.length);
    const fin = finishedGameActions(this.id, () => this.el, this.nav);
    const vm: GameViewModel = {
      title: t('playLocal'),
      moves: this.moves,
      result: r,
      resultText: r ? (r.winner === BLACK ? t('blackWins') : r.winner === WHITE ? t('whiteWins') : t('draw')) : undefined,
      resultSub: r
        ? [r.reason === 'five' ? t('byFive') : t('boardFull'), t('movesCount', { n: this.moves.length }), this.endedAt ? t('timeUsed', { t: durationText(this.endedAt - this.startedAt) }) : '']
            .filter(Boolean)
            .join(' · ')
        : undefined,
      canPlay: !r,
      turnColor: turn,
      top: {
        label: t('whitePlayer'),
        avatar: '白',
        // 名字已经是"白方"，小字不再重复"执白"
        sub: t('movesSecond'),
        color: WHITE,
        status: !r && turn === WHITE ? t('whiteToMove') : '',
        active: !r && turn === WHITE,
      },
      bottom: {
        label: t('blackPlayer'),
        avatar: '黑',
        sub: `${t('movesFirst')} · ${t('moveNo', { n: this.moves.length + (r ? 0 : 1) })}`,
        color: BLACK,
        status: !r && turn === BLACK ? t('blackToMove') : '',
        active: !r && turn === BLACK,
      },
      actions: [
        { id: 'undo', label: t('undo'), icon: 'undo', onClick: () => this.undo(), disabled: !this.moves.length },
        { id: 'new', label: t('newGame'), icon: 'newGame', onClick: () => this.askNewGame() },
      ],
      endActions: [
        fin.analysis,
        { id: 'again', label: t('rematch'), onClick: () => this.newGame() },
        fin.share,
        { id: 'undo', label: t('undo'), onClick: () => this.undo() },
      ],
    };
    this.screen.render(vm);
  }

  dispose(): void {
    this.screen.dispose();
  }
}
