// 五档难度。前两档是"看一步、会犯错"的贪心走法，给新手赢的机会；
// 后三档是 alpha-beta 搜索，高级和大师还会算连续冲四（VCF）并检查对方的冲四杀。

export interface LevelConfig {
  level: number;
  mode: 'greedy' | 'search';
  /** 贪心：在前几个候选里按权重随机挑 */
  top?: number;
  /** 贪心：随机程度，越大越随意 */
  temp?: number;
  attack?: number;
  defense?: number;
  /** 贪心：用不用组合棋型（四三、双三）的加分 */
  combos?: boolean;
  /** 贪心：有五不下的概率 */
  missWin?: number;
  /** 贪心：对方冲四不挡的概率 */
  missBlock4?: number;
  /** 贪心：对方活三不特意去挡的概率 */
  missBlock3?: number;
  /** 搜索深度（步数） */
  depth?: number;
  /** 每一层最多看几个候选点 */
  width?: number;
  /** 每步思考的时间上限 */
  timeMs?: number;
  /** 连续冲四搜索的深度，0 表示不搜 */
  vcf?: number;
  vcfNodes?: number;
  /** 走之前检查对方有没有冲四杀 */
  safety?: boolean;
  safetyTries?: number;
  /** 分数相差不大时随机挑，让棋路有变化 */
  rootNoise?: number;
  /** 界面上至少"想"这么久，避免秒下显得突兀 */
  minDelayMs: number;
}

export const LEVELS: readonly LevelConfig[] = [
  {
    level: 1,
    mode: 'greedy',
    top: 8,
    temp: 2.2,
    attack: 1,
    defense: 0.7,
    combos: false,
    missWin: 0.2,
    missBlock4: 0.35,
    missBlock3: 0.5,
    minDelayMs: 450,
  },
  {
    level: 2,
    mode: 'greedy',
    top: 4,
    temp: 0.9,
    attack: 1,
    defense: 0.95,
    combos: true,
    missWin: 0,
    missBlock4: 0.05,
    missBlock3: 0.2,
    minDelayMs: 400,
  },
  {
    level: 3,
    mode: 'search',
    depth: 3,
    width: 9,
    timeMs: 600,
    vcf: 0,
    safety: false,
    rootNoise: 300,
    minDelayMs: 350,
  },
  {
    level: 4,
    mode: 'search',
    depth: 6,
    width: 11,
    timeMs: 1200,
    vcf: 12,
    vcfNodes: 6000,
    safety: true,
    safetyTries: 6,
    minDelayMs: 250,
  },
  {
    level: 5,
    mode: 'search',
    depth: 10,
    width: 13,
    timeMs: 2200,
    vcf: 20,
    vcfNodes: 25000,
    safety: true,
    safetyTries: 10,
    minDelayMs: 150,
  },
];

/** 给玩家的"提示"用高级的算法，但不带随机 */
export const HINT_LEVEL: LevelConfig = { ...LEVELS[3], timeMs: 1000, minDelayMs: 0 };

export function levelConfig(level: number): LevelConfig {
  return LEVELS[Math.min(Math.max(Math.round(level), 1), LEVELS.length) - 1];
}
