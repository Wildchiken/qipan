// 落子声：用 Web Audio 现场合成一声短促的"嗒"，不需要音频文件。
// 浏览器要求先有一次用户操作才能出声，所以对局刚打开时对方的第一手可能没有声音。

import { settings } from '../store/settings.ts';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  // 所有声音走同一个总音量，几种声音之间响度一致
  master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);
  return ctx;
}

/** 准备好出声：关了声音、浏览器不支持时返回 null */
function ready(): { ac: AudioContext; out: GainNode } | null {
  if (!settings().sound) return null;
  const ac = audio();
  if (!ac || !master) return null;
  if (ac.state === 'suspended') void ac.resume();
  return { ac, out: master };
}

/** 一个很快衰减的正弦音（钟、磬的一个分音） */
function tone(ac: AudioContext, out: AudioNode, freq: number, at: number, peak: number, decay: number): void {
  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, at);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + decay + 0.05);
}

/** 一小段带通噪声：棋子碰撞的"嗒" */
function click(ac: AudioContext, out: AudioNode, at: number, freq: number, gain: number, dur = 0.05): void {
  const len = Math.floor(ac.sampleRate * dur);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const src = ac.createBufferSource();
  src.buffer = buf;
  const band = ac.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = freq;
  band.Q.value = 1.4;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(band).connect(g).connect(out);
  src.start(at);
}

/** 提子：几颗子被拾起、轻轻碰在一起，子越多响得越密 */
export function playCapture(n: number): void {
  const a = ready();
  if (!a) return;
  const now = a.ac.currentTime + 0.12;
  const k = Math.min(Math.max(n, 1), 5);
  for (let i = 0; i < k + 1; i++) click(a.ac, a.out, now + i * 0.055 + Math.random() * 0.015, 3600 + Math.random() * 900, 0.28 - i * 0.03, 0.035);
}

/** 终局：赢了是一声明亮的磬，输了低一些、短一些，和棋居中 */
export function playResult(kind: 'win' | 'loss' | 'draw'): void {
  const a = ready();
  if (!a) return;
  const now = a.ac.currentTime;
  const base = kind === 'win' ? 660 : kind === 'draw' ? 520 : 392;
  const decay = kind === 'loss' ? 1.1 : 1.8;
  // 不协和的高分音让它听起来像金属/石磬而不是电子音
  tone(a.ac, a.out, base, now, 0.22, decay);
  tone(a.ac, a.out, base * 2.76, now, 0.06, decay * 0.5);
  tone(a.ac, a.out, base * 5.4, now, 0.025, decay * 0.25);
  if (kind === 'win') tone(a.ac, a.out, base * 1.5, now + 0.14, 0.12, decay * 0.8);
}

/** 读秒：自己的钟最后 10 秒，每秒一声轻的木鱼 */
export function playTick(last: boolean): void {
  const a = ready();
  if (!a) return;
  const now = a.ac.currentTime;
  click(a.ac, a.out, now, last ? 1500 : 1100, 0.22, 0.04);
  tone(a.ac, a.out, last ? 880 : 620, now, 0.05, 0.09);
}

/** 棋子落在木盘上的声音：一小段带通噪声（清脆）加一个很快衰减的低音（厚度） */
export function playStone(): void {
  if (settings().vibrate) navigator.vibrate?.(10);
  const a = ready();
  if (!a) return;
  const { ac, out } = a;
  const now = ac.currentTime;

  const len = Math.floor(ac.sampleRate * 0.05);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4);
  const noise = ac.createBufferSource();
  noise.buffer = buf;
  const band = ac.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = 2400 + Math.random() * 400;
  band.Q.value = 1.4;
  const ng = ac.createGain();
  ng.gain.value = 0.55;
  noise.connect(band).connect(ng).connect(out);
  noise.start(now);

  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(260, now);
  osc.frequency.exponentialRampToValueAtTime(120, now + 0.08);
  const og = ac.createGain();
  og.gain.setValueAtTime(0.0001, now);
  og.gain.exponentialRampToValueAtTime(0.35, now + 0.004);
  og.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
  osc.connect(og).connect(out);
  osc.start(now);
  osc.stop(now + 0.12);
}

/** 朋友进房：两声轻快的"叮咚" */
export function playJoin(): void {
  const a = ready();
  if (!a) return;
  const now = a.ac.currentTime;
  tone(a.ac, a.out, 784, now, 0.12, 0.5);
  tone(a.ac, a.out, 1046, now + 0.13, 0.12, 0.7);
}
