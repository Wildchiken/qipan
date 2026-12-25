// 六档难度。前两档是"看一步、会犯错"的贪心走法，给新手赢的机会；
// 后四档是 alpha-beta 搜索。中级、高级、大师像人一样偶尔走神（slip），越往上越少；宗师每一手都算到底。
// 各档的强弱是用四种水平的模拟玩家量出来的：node scripts/level-check.ts，数字见 docs/开发说明.md。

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
  /** 搜索：有多大机会这一手不往下算，像人走神一样凭感觉下（冲四还是一定挡） */
  slip?: number;
  /** 走神时看漏对方活三的概率 */
  slipBlock3?: number;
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
    temp: 1.8,
    attack: 1,
    defense: 0.7,
    combos: false,
    missWin: 0.08,
    missBlock4: 0.12,
    missBlock3: 0.4,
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
    slip: 0.45,
    slipBlock3: 0.1,
    rootNoise: 300,
    minDelayMs: 350,
  },
  {
    level: 4,
    mode: 'search',
    depth: 4,
    width: 11,
    timeMs: 1200,
    vcf: 4,
    vcfNodes: 6000,
    safety: false,
    slip: 0.22,
    slipBlock3: 0.15,
    minDelayMs: 250,
  },
  // 算得比高级深、几乎不走神，一盘里大约有一次机会：能赢，但要抓得住
  {
    level: 5,
    mode: 'search',
    depth: 6,
    width: 12,
    timeMs: 1500,
    vcf: 10,
    vcfNodes: 10000,
    safety: true,
    safetyTries: 6,
    slip: 0.08,
    slipBlock3: 0,
    minDelayMs: 200,
  },
  {
    level: 6,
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

/** 不是给人挑的档：每一手都算到底、不走神，又比宗师快。给"提示"、做题的防守方和出题用 */
export const STEADY: LevelConfig = { level: 4, mode: 'search', depth: 6, width: 11, timeMs: 1200, vcf: 12, vcfNodes: 6000, safety: true, safetyTries: 6, minDelayMs: 0 };

export const HINT_LEVEL: LevelConfig = { ...STEADY, timeMs: 1000 };

export function levelConfig(level: number): LevelConfig {
  return LEVELS[Math.min(Math.max(Math.round(level), 1), LEVELS.length) - 1];
}
