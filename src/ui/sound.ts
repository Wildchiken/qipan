// 出声：把 src/sound/voices.ts 算好的石头、木头、琴弦放出来，摆好左右和远近。
// 浏览器要先有一次操作才准出声：第一次碰屏幕时就把声音打开、把常用的算好，第一手棋就有声。

import { settings } from '../store/settings.ts';
import { block, bowl, clink, lift, room, stone, string, type Wave } from '../sound/voices.ts';

let ac: AudioContext | null = null;
let dry: GainNode;
let hall: GainNode;

function audio(): AudioContext | null {
  if (ac) return ac;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  const a = new AC({ latencyHint: 'interactive' });
  dry = a.createGain();
  dry.gain.value = 0.7;
  dry.connect(a.destination);
  hall = a.createGain();
  // 屋子里的回声，各种声音分到的多少不一样。算它要一会儿，晚一步接上，不拖住第一声
  setTimeout(() => {
    const [l, r] = [room(a.sampleRate, 0), room(a.sampleRate, 1)];
    const b = a.createBuffer(2, l.length, a.sampleRate);
    b.copyToChannel(l, 0);
    b.copyToChannel(r, 1);
    const echo = a.createConvolver();
    echo.normalize = false;
    echo.buffer = b;
    hall.connect(echo).connect(dry);
  }, 300);
  ac = a;
  return a;
}

const made = new Map<string, AudioBuffer>();
function sample(a: AudioContext, key: string, make: (rate: number) => Wave, rate = a.sampleRate): AudioBuffer {
  let b = made.get(key);
  if (!b) {
    const w = make(rate);
    b = a.createBuffer(1, w.length, rate);
    b.copyToChannel(w, 0);
    made.set(key, b);
  }
  return b;
}

/** 准备好出声：关了声音、浏览器不支持时返回 null */
function ready(): AudioContext | null {
  if (!settings().sound) return null;
  const a = audio();
  // 手机接完电话、切回来以后，状态可能是 interrupted
  if (a && a.state !== 'running') void a.resume().catch(() => undefined);
  return a;
}

interface How {
  gain: number;
  /** 多久以后响（秒） */
  at?: number;
  /** 左右：-1 到 1 */
  pan?: number;
  rate?: number;
  /** 多少回声 */
  echo?: number;
}
function put(a: AudioContext, b: AudioBuffer, { gain, at = 0, pan = 0, rate = 1, echo = 0.06 }: How): void {
  const s = a.createBufferSource();
  s.buffer = b;
  s.playbackRate.value = rate;
  const g = a.createGain();
  g.gain.value = gain;
  s.connect(g);
  let end: AudioNode = g;
  if (pan && a.createStereoPanner) {
    const p = a.createStereoPanner();
    p.pan.value = pan;
    g.connect(p);
    end = p;
  }
  end.connect(dry);
  const e = a.createGain();
  e.gain.value = echo;
  end.connect(e).connect(hall);
  s.start(a.currentTime + at);
}

const KINDS = 5;
const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const pick = (n: number) => Math.floor(Math.random() * n);

const GESTURES = ['pointerdown', 'pointerup', 'keydown'] as const;
let warmed = false;
/** 第一次碰屏幕：打开声音，空下来时把落子声都算好 */
function wake(): void {
  const a = ready();
  if (!a) return;
  // 有的浏览器按下还不算、抬起才算：真打开了才不再管
  if (a.state !== 'running') {
    a.addEventListener('statechange', wake, { once: true });
    return;
  }
  for (const e of GESTURES) removeEventListener(e, wake, true);
  if (warmed) return;
  warmed = true;
  const jobs = Array.from({ length: KINDS * 2 }, (_, i) => () => void stoneOf(a, i % 2 === 0, i >> 1));
  // 终局那几句琴也提前算好，赢的那一刻不卡画面
  for (const p of [PHRASE.win, PHRASE.loss, PHRASE.solved] as Phrase[]) for (const [f, , , h] of p) jobs.push(() => void note(a, f, !!h));
  const next = () => {
    jobs.shift()?.();
    if (jobs.length) setTimeout(next, 30);
  };
  setTimeout(next, 60);
}
if (typeof window !== 'undefined') {
  for (const e of GESTURES) addEventListener(e, wake, { capture: true, passive: true });
  // 打开声音设备要占一百毫秒：画面都出来以后先开好等着，不赶在第一次点下去的时候。这时还不出声
  addEventListener('load', () => setTimeout(() => settings().sound && audio(), 3500));
}

const stoneOf = (a: AudioContext, black: boolean, kind: number) => sample(a, `stone${black ? 'b' : 'w'}${kind}`, (r) => stone(r, black, kind));

let lastStone = -1e9;
let lastKind = -1;
/** 落子。x、y 是在棋盘上的位置（0 到 1）：左边的从左边响，靠边的比中间紧一点 */
export function playStone(black = true, x = 0.5, y = 0.5): void {
  if (settings().vibrate) navigator.vibrate?.(10);
  const a = ready();
  if (!a) return;
  // 拖着翻棋谱时一秒过十几手：轻一些，太密的略过
  const gap = performance.now() - lastStone;
  if (gap < 45) return;
  lastStone = performance.now();
  // 不连着用同一种碰法
  let kind = pick(KINDS);
  if (kind === lastKind) kind = (kind + 1) % KINDS;
  lastKind = kind;
  const edge = Math.max(Math.abs(x - 0.5), Math.abs(y - 0.5)) * 2;
  put(a, stoneOf(a, black, kind), { gain: rand(0.8, 0.94) * (gap < 160 ? 0.45 : 1), pan: (x - 0.5) * 0.7, rate: 1 + (edge - 0.5) * 0.06 + rand(-0.008, 0.008), echo: 0.07 });
}

/** 悔棋、往回翻：拿起一颗 */
export function playLift(x = 0.5): void {
  const a = ready();
  if (!a || performance.now() - lastStone < 60) return;
  lastStone = performance.now();
  put(a, sample(a, 'lift', lift), { gain: 0.34, pan: (x - 0.5) * 0.7, rate: rand(0.94, 1.06), echo: 0.05 });
}

/** 山脊上的棋子经过一级难度：石头上轻轻一点，越高越亮 */
export function playNotch(level: number): void {
  const a = ready();
  if (!a) return;
  put(a, stoneOf(a, true, level % KINDS), { gain: 0.2, pan: (level - 2) * 0.12, rate: 1.12 + level * 0.09, echo: 0.1 });
}

/** 提子：几颗子拿在手里碰着响，再一颗颗落进棋盒 */
export function playCapture(n: number): void {
  const a = ready();
  if (!a) return;
  const k = Math.min(Math.max(n, 1), 6);
  let t = 0.13;
  for (let i = 0; i < k; i++) {
    put(a, sample(a, `clink${i % 4}`, (r) => clink(r, i % 4)), { gain: rand(0.2, 0.3), at: t, pan: rand(-0.15, 0.15), rate: rand(0.95, 1.05), echo: 0.05 });
    t += rand(0.045, 0.075);
  }
  t += 0.1;
  for (let i = 0; i < k; i++) {
    put(a, sample(a, `bowl${i % 3}`, (r) => bowl(r, i % 3)), { gain: rand(0.34, 0.46) * (i ? 0.75 : 1), at: t, pan: 0.25, rate: rand(0.96, 1.05), echo: 0.09 });
    t += rand(0.05, 0.095);
  }
}

// 古琴正调的几个音（F 调五声）
const F2 = 87.31, C3 = 130.81, D3 = 146.83, F3 = 174.61, G3 = 196, A3 = 220, C4 = 261.63, D4 = 293.66, F4 = 349.23, A4 = 440, C5 = 523.25;
/** 一句琴：[音, 第几秒, 多响, 是不是泛音] */
type Phrase = readonly (readonly [number, number, number, boolean?])[];
const PHRASE = {
  // 五颗子连成五个音，一个个往上，最后落在低弦上：山从五颗子底下长出来
  win: [[C3, 0, 0.42], [F3, 0.16, 0.38], [G3, 0.32, 0.38], [A3, 0.48, 0.4], [C4, 0.64, 0.44], [F2, 0.85, 0.5], [F4, 0.87, 0.24, true]],
  loss: [[D3, 0, 0.38], [C3, 0.3, 0.4], [F2, 0.65, 0.4]],
  draw: [[C3, 0, 0.4], [F3, 0.3, 0.34], [C3, 0.34, 0.2]],
  // 做对一道题：两个泛音，不抢
  solved: [[C4, 0, 0.3, true], [F4, 0.14, 0.32, true], [A4, 0.3, 0.22, true]],
  // 人来了
  join: [[F4, 0, 0.36, true], [C5, 0.19, 0.32, true], [F3, 0.21, 0.16]],
  // 轮到你了：比人来了更轻
  call: [[D4, 0, 0.32, true], [A4, 0.16, 0.26, true]],
} satisfies Record<string, Phrase>;

/** 琴声里没有太高的音，用一半的精度算，快一倍 */
const note = (a: AudioContext, f: number, h: boolean) => sample(a, `string${f}${h ? 'h' : ''}`, (r) => string(r, f, h), 24000);

function play(name: keyof typeof PHRASE): void {
  const a = ready();
  if (!a) return;
  const p: Phrase = PHRASE[name];
  // 先全部算好再排时间，头一句也不会散
  const notes = p.map(([f, , , h]) => note(a, f, !!h));
  p.forEach(([, at, gain], i) => put(a, notes[i], { gain, at: 0.02 + at, pan: (i % 2 ? 1 : -1) * 0.12, echo: 0.24 }));
}

/** 终局 */
export const playResult = (kind: 'win' | 'loss' | 'draw'): void => play(kind);
/** 做对了一题、学会了一课 */
export const playSolved = (): void => play('solved');
/** 朋友进房、配上了 */
export const playJoin = (): void => play('join');
/** 人在别的窗口，轮到他了 */
export const playCall = (): void => play('call');

/** 读秒：自己的钟最后 10 秒，每秒一声木鱼，最后三声高一些 */
export function playTick(last: boolean): void {
  const a = ready();
  if (!a) return;
  put(a, sample(a, last ? 'block1' : 'block0', (r) => block(r, last)), { gain: last ? 0.5 : 0.36, echo: 0.08 });
}
