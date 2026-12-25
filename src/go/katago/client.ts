// 和完整围棋的电脑线程通信。线程一直留着（模型只加载一次），取消只是通知它停下。

import type { Estimate, FullLevel, GoStep, HINT_LEVEL } from './engine.ts';
import type { Color } from '../../game/rules.ts';
import type { LabResult, Ply } from '../../lab/state.ts';
import type { KataRequest, KataResponse } from './worker.ts';

export type Progress = (loaded: number, total: number) => void;

type MoveReply = Extract<KataResponse, { type: 'move' }>;

let shared: Worker | null = null;
let seq = 0;

export class KataClient {
  private pending = new Map<number, { resolve: (r: KataResponse) => void; progress?: Progress; step?: (s: GoStep) => void; lab?: (r: LabResult) => void }>();
  private onMsg = (e: MessageEvent<KataResponse>) => {
    const p = this.pending.get(e.data.id);
    if (!p) return;
    if (e.data.type === 'progress') {
      p.progress?.(e.data.loaded, e.data.total);
      return;
    }
    if (e.data.type === 'step') {
      p.step?.(e.data.step);
      return;
    }
    if (e.data.type === 'lab') {
      p.lab?.(e.data.result);
      return;
    }
    this.pending.delete(e.data.id);
    p.resolve(e.data);
  };

  /** 线程没载入（断网，或者网站刚更新、旧文件已经不在了）：都按出错处理，下次用时重开一个 */
  private onError = () => {
    shared?.terminate();
    shared = null;
    const waiting = [...this.pending];
    this.pending.clear();
    for (const [id, p] of waiting) p.resolve({ id, type: 'error', message: 'worker' });
  };

  private worker(): Worker {
    shared ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    shared.addEventListener('message', this.onMsg);
    shared.addEventListener('error', this.onError);
    return shared;
  }

  private send(req: KataRequest, progress?: Progress, step?: (s: GoStep) => void, lab?: (r: LabResult) => void): Promise<KataResponse> {
    const w = this.worker();
    return new Promise((resolve) => {
      this.pending.set(req.id, { resolve, progress, step, lab });
      w.postMessage(req);
    });
  }

  /** 想一手；被取消返回 null，出错抛出 */
  async move(moves: readonly number[], size: number, level: FullLevel | typeof HINT_LEVEL, progress?: Progress): Promise<MoveReply | null> {
    const id = this.nextId();
    this.alive.add(id);
    const r = await this.send({ id, type: 'move', moves: [...moves], size, level }, progress);
    if (!this.alive.has(id)) return null;
    if (r.type === 'error') throw new Error(r.message);
    this.alive.delete(id);
    return r as MoveReply;
  }

  async estimate(moves: readonly number[], size: number, progress?: Progress): Promise<Estimate> {
    const id = this.nextId();
    const r = await this.send({ id, type: 'estimate', moves: [...moves], size }, progress);
    if (r.type !== 'estimate') throw new Error(r.type === 'error' ? r.message : 'estimate');
    return r.est;
  }

  /** 复盘：从第 from 手之后的局面估到终局，每估完一个调一次 onStep；被取消时不再回调 */
  async analyze(moves: readonly number[], size: number, from: number, onStep: (s: GoStep) => void, progress?: Progress): Promise<void> {
    const id = this.nextId();
    this.alive.add(id);
    const r = await this.send({ id, type: 'analyze', moves: [...moves], size, from }, progress, (s) => {
      if (this.alive.has(id)) onStep(s);
    });
    this.alive.delete(id);
    if (r.type === 'error') throw new Error(r.message);
  }

  /** AI 分析的胜率曲线：按 order 的次序估，每估完一个调一次 onStep */
  async curve(plies: readonly Ply[], size: number, order: readonly number[], onStep: (s: GoStep) => void): Promise<void> {
    const id = this.nextId();
    this.alive.add(id);
    const r = await this.send({ id, type: 'curve', plies: [...plies], size, order: [...order] }, undefined, (s) => {
      if (this.alive.has(id)) onStep(s);
    });
    const live = this.alive.delete(id);
    if (live && r.type === 'error') throw new Error(r.message);
  }

  /** AI 分析：任意局面，边算边回调；被取消就不再回调 */
  async lab(plies: readonly Ply[], size: number, c: Color, onUpdate: (r: LabResult) => void, progress?: Progress): Promise<void> {
    const id = this.nextId();
    this.alive.add(id);
    const ok = () => this.alive.has(id);
    const r = await this.send({ id, type: 'lab', plies: [...plies], size, c }, (a, b) => ok() && progress?.(a, b), undefined, (x) => ok() && onUpdate(x));
    const live = ok();
    this.alive.delete(id);
    if (live && r.type === 'error') throw new Error(r.message);
  }

  /** 还算数的请求（取消后回来的结果作废） */
  private alive = new Set<number>();

  /** 几处共用一个线程：编号不能撞 */
  private nextId(): number {
    return ++seq;
  }

  cancel(): void {
    // 正在想的那一手：让线程停下，回来的结果作废
    const ids = [...this.pending.keys()];
    if (!ids.length) return;
    shared?.postMessage({ id: 0, type: 'cancel', ids } satisfies KataRequest);
    for (const id of ids) this.alive.delete(id);
  }

  dispose(): void {
    this.cancel();
    shared?.removeEventListener('message', this.onMsg);
    shared?.removeEventListener('error', this.onError);
  }
}
