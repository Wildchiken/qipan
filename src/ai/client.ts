import type { AIRequest, AIResponse } from './worker.ts';

/** 和后台 AI 线程通信。取消时直接结束线程，下次用时再开一个，避免旧的计算继续占用 CPU。 */
export class AIClient {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, (r: AIResponse) => void>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<AIResponse>) => {
      const done = this.pending.get(e.data.id);
      if (!done) return;
      this.pending.delete(e.data.id);
      done(e.data);
    };
    this.worker = w;
    return w;
  }

  ask(moves: readonly number[], level: number, hint = false): Promise<AIResponse> {
    const w = this.ensure();
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      const req: AIRequest = { id, moves: [...moves], level, hint };
      w.postMessage(req);
    });
  }

  /** 放弃所有还在算的请求 */
  cancel(): void {
    if (!this.pending.size) return;
    this.worker?.terminate();
    this.worker = null;
    for (const [id, done] of this.pending) done({ id, move: -1, ms: 0, cancelled: true });
    this.pending.clear();
  }

  dispose(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }
}
