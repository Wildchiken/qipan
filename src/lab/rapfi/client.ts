// 分析页和深度分析线程之间。没准备好、下不来、手机带不动都不要紧：分析页照旧用自己的引擎。

import { readJSON, writeJSON } from '../../modes/types.ts';
import type { Color } from '../../game/rules.ts';
import type { LabResult, Ply } from '../state.ts';
import type { DeepRequest, DeepResponse } from './worker.ts';

/** 手机上开过一次就记住 */
const KEY = 'qipan.deep';

/** 不用问就下载：以前开过，或者是电脑。手机可能在用流量（iPhone 不告诉网页），开了省流量的电脑也先问 */
const auto = (): boolean =>
  readJSON<number>(KEY) === 1 || (matchMedia('(hover: hover) and (pointer: fine)').matches && !(navigator as { connection?: { saveData?: boolean } }).connection?.saveData);

export class DeepClient {
  /** ask：等人点一下才下载；off：没下成，或者算到一半坏了 */
  state: 'ask' | 'loading' | 'ready' | 'off' = 'ask';
  /** 下载到几成 */
  progress = 0;
  private worker: Worker | null = null;
  private seq = 0;
  private onLab: { id: number; f: (r: LabResult) => void } | null = null;
  private onCurve: { id: number; f: (k: number, black: number) => void } | null = null;
  private gone = false;
  private readonly onState: () => void;

  constructor(onState: () => void) {
    this.onState = onState;
    if (auto()) this.open();
  }

  /** 人点了"开启"或"重试" */
  start(): void {
    if (this.state === 'loading' || this.state === 'ready') return;
    writeJSON(KEY, 1);
    this.open();
    this.onState();
  }

  private open(): void {
    this.state = 'loading';
    this.progress = 0;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker = w;
    w.onmessage = (e: MessageEvent<DeepResponse>) => this.take(e.data);
    w.onerror = () => this.fail();
  }

  private take(m: DeepResponse): void {
    if (m.type === 'lab') return void (this.onLab?.id === m.id && this.onLab.f(m.r));
    if (m.type === 'curve') return void (this.onCurve?.id === m.id && this.onCurve.f(m.k, m.black));
    if (m.type === 'error') return this.fail();
    if (m.type === 'progress') this.progress = m.p;
    else {
      this.state = 'ready';
      // 人已经走了，只是让它下完存好
      if (this.gone) return this.kill();
    }
    if (!this.gone) this.onState();
  }

  private fail(): void {
    this.kill();
    this.state = 'off';
    if (!this.gone) this.onState();
  }

  private kill(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  private send(m: DeepRequest): void {
    this.worker?.postMessage(m);
  }

  lab(plies: readonly Ply[], c: Color, f: (r: LabResult) => void): void {
    this.onLab = { id: ++this.seq, f };
    this.send({ type: 'lab', id: this.seq, plies: [...plies], c });
  }

  curve(plies: readonly Ply[], base: number, f: (k: number, black: number) => void): void {
    this.onCurve = { id: ++this.seq, f };
    this.send({ type: 'curve', id: this.seq, plies: [...plies], base });
  }

  stopCurve(): void {
    this.onCurve = null;
    this.send({ type: 'stop-curve' });
  }

  /** 离开分析页：正在下载就让它下完，下次不用从头来；下好了的直接关掉，不占内存 */
  dispose(): void {
    this.gone = true;
    if (this.state !== 'loading') this.kill();
  }
}
