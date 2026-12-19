// 一盘下完的棋，不管来自本机记录还是别人发来的链接，复盘分析和分享都用这一个形状。

import { t } from '../i18n.ts';
import { BLACK, WHITE, type Color, type GameResult, type Rule } from '../game/rules.ts';
import { encodeGame, type SharedGame } from '../game/share-code.ts';
import { getRecord, type GameRecord } from '../store/records.ts';
import type { ActionDef } from '../ui/game-screen.ts';
import { openShareSheet } from '../ui/share-sheet.ts';
import { settings } from '../store/settings.ts';
import { recordTitle } from '../ui/records.ts';
import type { GoCfg } from '../go/rules.ts';

export interface GameSource {
  moves: number[];
  result: GameResult | null;
  /** 双方名字；null 时显示"黑方/白方" */
  black: string | null;
  white: string | null;
  date: number;
  /** 本机这一方（复盘统计"你"的好棋、败着） */
  me?: Color;
  /** 规则：职业规则复盘时黑棋避开禁手 */
  rule: Rule;
  /** 职业规则的开局摆子到第几手为止（这几手不评） */
  openEnd: number;
  /** 吃子围棋：路数和目标（没有就是五子棋） */
  go?: GoCfg;
  /** 完整围棋：终局确认的死子 */
  dead?: number[];
  /** 分析页返回到哪 */
  back: string;
  /** 分析页地址 */
  analysisPath: string;
}

export function sourceFromRecord(r: GameRecord): GameSource {
  const mine = settings().nickname;
  const other = r.mode === 'local' ? null : recordTitle(r);
  const name = (c: Color): string | null => {
    if (r.me === undefined) return null;
    return r.me === c ? mine : other;
  };
  return {
    moves: r.moves,
    result: r.result,
    black: name(BLACK),
    white: name(WHITE),
    date: r.endedAt,
    me: r.me,
    rule: r.rule ?? 'free',
    openEnd: r.rule === 'renju' ? (r.openEnd ?? Math.min(3, r.moves.length)) : 0,
    go: r.game === 'go' ? r.go : undefined,
    dead: r.dead,
    back: `/records/${encodeURIComponent(r.id)}`,
    analysisPath: `/records/${encodeURIComponent(r.id)}/analysis`,
  };
}

export function sourceFromShared(code: string, g: SharedGame): GameSource {
  return {
    moves: g.moves,
    result: g.result,
    black: g.black,
    white: g.white,
    date: g.date,
    rule: g.rule ?? 'free',
    openEnd: g.openEnd ?? 0,
    go: g.go,
    dead: g.dead,
    back: `/g/${code}`,
    analysisPath: `/g/${code}/analysis`,
  };
}

/** 显示用的名字：本人没取名时叫"你"，其余叫"黑方/白方" */
export function sideName(src: GameSource, c: Color): string {
  const n = c === BLACK ? src.black : src.white;
  if (n) return n;
  if (src.me === c) return t('you');
  return c === BLACK ? t('blackPlayer') : t('whitePlayer');
}

export function shareCode(src: GameSource): string {
  return encodeGame({ moves: src.moves, result: src.result, black: src.black, white: src.white, date: src.date, rule: src.rule, openEnd: src.openEnd, go: src.go, dead: src.dead });
}

/** 对局结束后的"复盘分析""分享"两个按钮（人机、同屏、联机共用） */
export function finishedGameActions(
  recordId: string,
  host: () => HTMLElement,
  nav: (path: string) => void,
): { analysis: ActionDef; share: ActionDef } {
  return {
    analysis: {
      id: 'analysis',
      label: t('analysis'),
      primary: true,
      onClick: () => nav(`/records/${encodeURIComponent(recordId)}/analysis`),
    },
    share: {
      id: 'share',
      label: t('share'),
      onClick: () => {
        const r = getRecord(recordId);
        if (r) openShareSheet(host(), sourceFromRecord(r));
      },
    },
  };
}
