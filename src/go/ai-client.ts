import type { GoAIRequest, GoAIResponse } from './ai-worker.ts';
import type { GoLevel } from './ai.ts';

/** 和吃子围棋的电脑线程通信；取消时直接结束线程 */
export class GoAIClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, (r: GoAIResponse) => void>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./ai-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<GoAIResponse>) => {
      const done = this.pending.get(e.data.id);
      if (!done) return;
      this.pending.delete(e.data.id);
      done(e.data);
    };
    this.worker = w;
    return w;
  }

  ask(moves: readonly number[], size: number, target: number, level: GoLevel): Promise<GoAIResponse> {
    const w = this.ensure();
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      const req: GoAIRequest = { id, moves: [...moves], size, target, level };
      w.postMessage(req);
    });
  }

  cancel(): void {
    if (!this.pending.size) return;
    this.worker?.terminate();
    this.worker = null;
    for (const [id, done] of this.pending) done({ id, move: -1, cancelled: true });
    this.pending.clear();
  }

  dispose(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }
}
