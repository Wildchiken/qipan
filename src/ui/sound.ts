// 落子声：用 Web Audio 现场合成一声短促的"嗒"，不需要音频文件。
// 浏览器要求先有一次用户操作才能出声，所以对局刚打开时对方的第一手可能没有声音。

import { settings } from '../store/settings.ts';

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  return ctx;
}

/** 棋子落在木盘上的声音：一小段带通噪声（清脆）加一个很快衰减的低音（厚度） */
export function playStone(): void {
  if (settings().vibrate) navigator.vibrate?.(10);
  if (!settings().sound) return;
  const ac = audio();
  if (!ac) return;
  if (ac.state === 'suspended') void ac.resume();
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
  noise.connect(band).connect(ng).connect(ac.destination);
  noise.start(now);

  const osc = ac.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(260, now);
  osc.frequency.exponentialRampToValueAtTime(120, now + 0.08);
  const og = ac.createGain();
  og.gain.setValueAtTime(0.0001, now);
  og.gain.exponentialRampToValueAtTime(0.35, now + 0.004);
  og.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
  osc.connect(og).connect(ac.destination);
  osc.start(now);
  osc.stop(now + 0.12);
}
