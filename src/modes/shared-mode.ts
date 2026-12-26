// 别人发来的棋谱链接 /g/<编码>：不用登录，逐手回放；可以让电脑分析，也可以自己来下一盘。

import { t } from '../i18n.ts';
import { BLACK, WHITE, type Color } from '../game/rules.ts';
import { decodeGame } from '../game/share-code.ts';
import { GameScreen, type ActionDef } from '../ui/game-screen.ts';
import { openShareSheet } from '../ui/share-sheet.ts';
import { sideName, sourceFromShared, type GameSource } from './game-source.ts';
import { dateText, endHowText } from './format.ts';
import type { Navigate, Screen } from './types.ts';
import { goReplayPosition, goSubtitle } from '../go/view.ts';

export class SharedMode implements Screen {
  readonly back: string;
  readonly quiet = true;
  readonly el: HTMLElement;
  private readonly screen: GameScreen;
  private readonly src: GameSource | null;

  constructor(
    private readonly nav: Navigate,
    code: string,
  ) {
    const g = decodeGame(code);
    this.back = g?.go ? '/go' : '/';
    this.src = g ? sourceFromShared(code, g) : null;
    this.screen = new GameScreen({ onPlay: () => undefined, onBack: () => nav(g?.go ? '/go' : '/'), nav, tab: null, size: g?.go?.size });
    this.el = this.screen.el;
    this.render();
  }

  rerender(): void {
    this.render();
  }

  private render(): void {
    const src = this.src;
    if (!src) {
      this.screen.render({
        title: t('sharedGame'),
        moves: [],
        result: null,
        canPlay: false,
        turnColor: BLACK,
        top: { label: '', color: WHITE },
        bottom: { label: '', color: BLACK },
        actions: [],
        notice: { lost: true, text: t('badLink'), error: t('errBrushLink'), actions: [{ id: 'home', label: t('playToo'), primary: true, onClick: () => this.nav('/') }] },
      });
      return;
    }
    const line = (c: Color) => {
      const name = sideName(src, c);
      return { label: name, avatar: [...name][0], color: c, sub: c === BLACK ? t('playsBlack') : t('playsWhite') };
    };
    const r = src.result;
    const text = !r ? '' : r.winner === 0 ? t('draw') : r.winner === BLACK ? t('blackWins') : t('whiteWins');
    const go = src.go;
    const how = endHowText(r, go?.target);
    const end: ActionDef[] = [
      ...(go && go.target !== 0 ? [] : [{ id: 'analysis', label: t('analyze'), primary: true, onClick: () => this.nav(src.analysisPath) }]),
      { id: 'play', label: t('playToo'), primary: !!go && go.target !== 0, onClick: () => this.nav(go ? '/go' : '/') },
      { id: 'share', label: t('share'), onClick: () => openShareSheet(this.el, src) },
    ];
    this.screen.render({
      title: `${t('sharedGame')} · ${sideName(src, BLACK)} ${t('imgVs')} ${sideName(src, WHITE)}`,
      subtitle: go ? goSubtitle(go.size, go.target) : src.rule === 'renju' ? t('ruleRenju') : undefined,
      positionAt: go ? goReplayPosition(src.moves, go.size, src.dead) : undefined,
      docTitle: go ? `${t('sharedGame')} · ${go.target === 0 ? t('gameGo') : t('goTitle')}` : undefined,
      moves: src.moves,
      result: r ?? { winner: 0, reason: 'draw' },
      resultText: text || t('sharedGame'),
      resultSub: [how, t('movesCount', { n: src.moves.length }), dateText(src.date)].filter(Boolean).join(' · '),
      canPlay: false,
      turnColor: BLACK,
      top: line(WHITE),
      bottom: line(BLACK),
      actions: [],
      endActions: end,
      replay: true,
    });
  }

  dispose(): void {
    this.screen.dispose();
  }
}
