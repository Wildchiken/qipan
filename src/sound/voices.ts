// 声音的来源：按真东西怎么响来算，不用音频文件。这里只管算出波形，不碰浏览器，测试里也能算。
// 一件东西被碰一下，会按自己固有的几个音高一起响、各自以不同的快慢停下来；石头的高而短，木头的低而闷，琴弦的长。

export type Wave = Float32Array<ArrayBuffer>;

/** 一个固有的音：[频率 Hz, 多响, 多久衰减到三分之一（毫秒）] */
type Mode = readonly [number, number, number];

/** 可重复的随机数：同一个号算出来的声音每次一样 */
function dice(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const blank = (rate: number, sec: number): Wave => new Float32Array(Math.ceil(rate * sec));

/** 在 at 秒处碰一下，让这些音响起来。soft：接触得多软（毫秒），越软高音越少 */
function strike(out: Wave, rate: number, at: number, modes: readonly Mode[], gain: number, soft: number): void {
  const from = Math.round(at * rate);
  const rise = Math.max(1, (soft / 1000) * rate);
  for (const [f, a, ms] of modes) {
    if (f > rate * 0.45) continue;
    // 接触时间比一个周期长，这个音就激不起来
    const amp = gain * a * Math.exp(-((f * soft) / 1000) * 0.9);
    const w = (2 * Math.PI * f) / rate;
    const k = Math.exp(-1 / ((ms / 1000) * rate));
    // 递推着算正弦，省得每个点都求一次
    const c = 2 * k * Math.cos(w);
    let y1 = 0;
    let y2 = -Math.sin(w) / k;
    const n = Math.min(out.length - from, Math.ceil((ms / 1000) * rate * 7));
    for (let i = 0; i < n; i++) {
      const y = c * y1 - k * k * y2;
      y2 = y1;
      y1 = y;
      out[from + i] += y * amp * Math.min(1, (i + 1) / rise);
    }
  }
}

/** 碰上那一瞬间的沙沙声，滤掉低的 */
function scrape(out: Wave, rate: number, at: number, ms: number, gain: number, rnd: () => number): void {
  const from = Math.round(at * rate);
  const n = Math.min(out.length - from, Math.ceil((ms / 1000) * rate * 5));
  let last = 0;
  for (let i = 0; i < n; i++) {
    const x = rnd() * 2 - 1;
    out[from + i] += (x - last) * 0.5 * gain * Math.exp(-i / ((ms / 1000) * rate));
    last = x;
  }
}

/** 收尾：去掉两头的突变，把最响处调到 peak */
function finish(out: Wave, peak: number): Wave {
  let top = 0;
  for (const v of out) top = Math.max(top, Math.abs(v));
  const g = top ? peak / top : 0;
  const tail = Math.min(out.length, 400);
  for (let i = 0; i < out.length; i++) out[i] *= g * Math.min(1, (out.length - 1 - i) / tail);
  return out;
}

const vary = (modes: readonly Mode[], pitch: number, rnd: () => number): Mode[] => modes.map(([f, a, ms]) => [f * pitch * (1 + (rnd() - 0.5) * 0.03), a * (0.75 + rnd() * 0.5), ms * (0.85 + rnd() * 0.3)]);

/** 厚木棋盘 */
const BOARD: Mode[] = [[196, 0.42, 40], [318, 0.62, 32], [467, 0.66, 24], [702, 0.62, 17], [1040, 0.6, 12], [1510, 0.5, 8]];
/** 云子：一小块石头 */
const STONE: Mode[] = [[2280, 0.62, 10], [3350, 0.7, 8.5], [4900, 0.42, 6], [7100, 0.2, 3.6]];
/** 两颗子互相碰：没有木头垫着，响得久一点 */
const CLINK: Mode[] = [[3420, 0.5, 20], [4980, 0.7, 17], [6870, 0.42, 12], [9240, 0.2, 7]];
/** 木棋盒：空心的 */
const BOWL: Mode[] = [[382, 0.8, 42], [614, 0.6, 30], [1120, 0.3, 15], [1830, 0.16, 8]];
/** 木鱼 */
const BLOCK: Mode[] = [[742, 1, 34], [1168, 0.42, 20], [2010, 0.2, 9], [3300, 0.08, 4]];

/** 落子：石头碰木盘，再极轻地弹一下。黑子重、沉，白子轻、亮。kind 是第几种碰法 */
export function stone(rate: number, black: boolean, kind: number): Wave {
  const rnd = dice(kind * 2 + (black ? 1 : 2) + 40);
  const out = blank(rate, 0.42);
  const body = black ? 0.95 : 1.07;
  const board = vary(BOARD, black ? 0.97 : 1.04, rnd);
  const chip = vary(STONE, body, rnd);
  strike(out, rate, 0, board, black ? 1.05 : 0.86, 0.5);
  strike(out, rate, 0, chip, black ? 0.78 : 1.12, 0.06);
  scrape(out, rate, 0, 1.1, 0.34, rnd);
  // 弹起来又落稳
  const t = 0.024 + rnd() * 0.013;
  strike(out, rate, t, chip, 0.17 + rnd() * 0.08, 0.08);
  strike(out, rate, t, board, 0.12, 0.7);
  strike(out, rate, t * 1.62, chip, 0.045, 0.1);
  return finish(out, 0.8);
}

/** 两颗子碰一下 */
export function clink(rate: number, kind: number): Wave {
  const rnd = dice(kind + 90);
  const out = blank(rate, 0.2);
  strike(out, rate, 0, vary(CLINK, 0.94 + rnd() * 0.14, rnd), 1, 0.05);
  scrape(out, rate, 0, 0.6, 0.18, rnd);
  strike(out, rate, 0.012 + rnd() * 0.012, vary(CLINK, 1.03, rnd), 0.3, 0.06);
  return finish(out, 0.6);
}

/** 一颗子落进木棋盒 */
export function bowl(rate: number, kind: number): Wave {
  const rnd = dice(kind + 170);
  const out = blank(rate, 0.4);
  strike(out, rate, 0, vary(BOWL, 0.96 + rnd() * 0.08, rnd), 1, 0.7);
  strike(out, rate, 0, vary(CLINK, 0.9, rnd), 0.22, 0.06);
  strike(out, rate, 0.045 + rnd() * 0.03, vary(CLINK, 1, rnd), 0.12, 0.06);
  strike(out, rate, 0.05 + rnd() * 0.03, vary(BOWL, 1.02, rnd), 0.2, 0.8);
  return finish(out, 0.7);
}

/** 拿起一颗子：指甲轻轻带过，没有碰木头 */
export function lift(rate: number): Wave {
  const rnd = dice(7);
  const out = blank(rate, 0.16);
  scrape(out, rate, 0, 7, 0.16, rnd);
  strike(out, rate, 0.004, vary(STONE, 0.9, rnd), 0.7, 0.12);
  strike(out, rate, 0.004, vary(BOARD, 1.3, rnd), 0.22, 0.9);
  return finish(out, 0.5);
}

/** 木鱼 */
export function block(rate: number, high: boolean): Wave {
  const rnd = dice(high ? 3 : 2);
  const out = blank(rate, 0.32);
  strike(out, rate, 0, vary(BLOCK, high ? 1.335 : 1, rnd), 1, 0.35);
  scrape(out, rate, 0, 1, 0.05, rnd);
  return finish(out, 0.6);
}

/** 古琴的一根弦。散音：按着整根弦弹，低而长；泛音：指头轻点在弦上，只剩几个分音，像钟 */
export function string(rate: number, freq: number, harmonic: boolean): Wave {
  const rnd = dice(Math.round(freq));
  const sec = harmonic ? 2.6 : 3.8;
  const out = blank(rate, sec);
  const raw = blank(rate, sec + 0.01);
  const count = harmonic ? 5 : Math.min(26, Math.floor(7000 / freq));
  // 低音弦停得慢
  const long = (harmonic ? 780 : 1150) * Math.pow(196 / freq, 0.35);
  for (let n = 1; n <= count; n++) {
    // 弹在靠岳山的地方：离端点八分之一
    const pluck = Math.abs(Math.sin(n * Math.PI * 0.127));
    const amp = (pluck / Math.pow(n, harmonic ? 1.9 : 1.25)) * (0.85 + rnd() * 0.3);
    const f = n * freq * Math.sqrt(1 + 0.00009 * n * n);
    const tau = ((long / (1 + 0.32 * (n - 1))) / 1000) * rate;
    // 一根弦往两个方向振，差一点点，听起来会呼吸
    for (const [off, k] of [[0, 0.68], [0.35 + rnd() * 0.3, 0.32]]) {
      const phase0 = rnd() * 0.4;
      const w = (2 * Math.PI * (f + off * (harmonic ? 0.6 : 1))) / rate;
      const r = Math.exp(-1 / tau);
      const c = 2 * r * Math.cos(w);
      let y1 = Math.sin(phase0 - w) / r;
      let y2 = Math.sin(phase0 - 2 * w) / (r * r);
      const end = Math.min(raw.length, Math.ceil(tau * 7));
      for (let i = 0; i < end; i++) {
        const y = c * y1 - r * r * y2;
        y2 = y1;
        y1 = y;
        raw[i] += y * amp * k;
      }
    }
  }
  // 刚弹出去弦绷得紧，音高微微往下落稳：开头放快一点点
  const bend = harmonic ? 0 : 0.0045 * 0.05 * rate;
  for (let i = 0; i < out.length; i++) {
    const t = i + bend * (1 - Math.exp(-i / (0.05 * rate)));
    const j = Math.floor(t);
    out[i] = raw[j] + (raw[j + 1] - raw[j]) * (t - j);
  }
  // 琴面跟着响一下，还有指甲离弦的一点声
  strike(out, rate, 0, [[118, 0.5, 60], [232, 0.4, 40], [410, 0.2, 22]], harmonic ? 0.05 : 0.22, 1.2);
  scrape(out, rate, 0, 2.2, harmonic ? 0.02 : 0.035, rnd);
  const soft = 0.0022 * rate;
  for (let i = 0; i < soft; i++) out[i] *= i / soft;
  return finish(out, 0.62);
}

/** 一间不大的木屋子：声音在里面来回几次就静下来。两只耳朵听到的不一样 */
export function room(rate: number, side: number): Wave {
  const rnd = dice(side + 900);
  const out = blank(rate, 1.5);
  const near = Math.round(0.009 * rate);
  let low = 0;
  for (let i = near; i < out.length; i++) {
    const t = i / rate;
    // 越往后高音越少：木头和纸吸掉了
    const open = 0.62 * Math.exp(-t * 3.2) + 0.05;
    low += (rnd() * 2 - 1 - low) * open;
    out[i] = low * Math.exp(-t / 0.27);
  }
  for (let k = 0; k < 6; k++) out[Math.round((0.007 + rnd() * 0.034) * rate)] += (rnd() < 0.5 ? -1 : 1) * (0.7 - k * 0.09);
  let sum = 0;
  for (const v of out) sum += v * v;
  const g = 1 / Math.sqrt(sum);
  for (let i = 0; i < out.length; i++) out[i] *= g;
  return out;
}
