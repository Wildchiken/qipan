export interface HillOptions {
  bold?: number;
  thin?: number;
  rough?: number;
  rubs?: number[][];
  floor?: number[];
  vary?: number;
  hairs?: number;
  knots?: [number, number][];
  unit?: number;
  deep?: number;
}
/** D 是每个点墨的厚度（0 到 3.4），Y 是每一列山脊的高度 */
export interface Sheet {
  W: number;
  H: number;
  q: number;
  D: Float32Array;
  Y: Float32Array;
}
export function hill(w: number, h: number, q: number, five: [number, number][], seed: number, o?: HillOptions): Sheet;
/** 一颗棋子：tone 是墨色，body 是盖不盖得住底下的线（都是 0 到 1） */
export function stone(n: number, v: number, ring: boolean): { tone: Float32Array; body: Float32Array };
/** 一张空的墨面；w、h 是网页像素，q 是放大几倍 */
export function sheet(w: number, h: number, q: number): Omit<Sheet, 'Y'>;
/** 一笔：pts 是 [x, y, 按多重]，w 笔宽，d 浓淡，dry 干湿 */
export function brush(S: Omit<Sheet, 'Y'>, pts: [number, number, number][], o: { w: number; d: number; den?: number; load?: number; use?: number; dry?: number; seed?: number }): void;
