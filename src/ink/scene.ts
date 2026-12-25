// 山的构图：两张首页的山（竖屏、横屏）各在一张定好大小的画布上画，页面再按屏幕缩放。
// 每一级难度的落脚点从这里取，画出来的山脊才会正好从棋子底下穿过。终局那座山没有固定构图：五颗子在哪，山就从哪长。

/** 五连的四种走向，各成一种山形 */
export type Ridge = 'flat' | 'tall' | 'up' | 'down';

/** 首页：画布大小，每一级难度的落脚点（画布宽、高的比例），floor 是山脚淡出的一段 */
export const HOME = {
  tall: { w: 390, h: 470, floor: [370, 459], stops: [[0.19, 0.7606], [0.322, 0.6845], [0.451, 0.5642], [0.575, 0.4227], [0.696, 0.2812], [0.82, 0.1591]] as [number, number][] },
  wide: { w: 1440, h: 900, floor: [720, 918], stops: [[0.5, 0.785], [0.5736, 0.709], [0.646, 0.603], [0.7152, 0.483], [0.7796, 0.364], [0.838, 0.26]] as [number, number][] },
};

/** 终局：山就长在这盘棋下完的样子上。坐标都是屏幕像素 */
export interface EndScene {
  w: number;
  h: number;
  ridge: Ridge;
  /** 连成的五颗子（从左到右，竖着的从上到下） */
  five: [number, number][];
  /** 一格多大 */
  cell: number;
  /** 赢的一方其余的子：远处的山头 */
  mine: [number, number][];
  /** 输的一方的子：山间的雾 */
  theirs: [number, number][];
  /** 写字的地方：左、上、右、下，山到这里淡出 */
  clear: [number, number, number, number];
}

/** 水：一颗子落在 at，荡开 rings 圈；月：at 是月亮，r 是它的半径，云从旁边过 */
export type Vignette = { kind: 'water'; w: number; h: number; q: number; vary: number; at: [number, number]; rings: number } | { kind: 'moon'; w: number; h: number; q: number; vary: number; at: [number, number]; r: number };

export type Job = Vignette | { kind: 'home'; wide: boolean; q: number; vary: number; from?: [number, number] } | { kind: 'end'; q: number; vary: number; scene: EndScene };

/** 画好的一张：ink 是墨色（开方后存成 0–255），when 是每一处什么时候洇到（小图，放大用） */
export interface Painting {
  W: number;
  H: number;
  ink: Uint8Array;
  w: number;
  h: number;
  when: Uint8Array;
  /** 终局的山：每一列山脊有多高（画布像素） */
  ridge?: Float32Array;
}
