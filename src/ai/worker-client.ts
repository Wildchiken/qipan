// 和后台电脑线程一问一答。取消时直接结束线程，下次用时再开一个，避免旧的计算继续占用 CPU。

export interface Answer {
  /** 下哪个点；没有是 -1 */
  move: number;
  /** 被取消了，结果作废 */
  cancelled?: boolean;
  /** 线程没载入（断网，或者网站刚更新、旧文件已经不在了） */
  failed?: boolean;
}

export class WorkerClient<Req extends { id: number }> {
  private worker: Worker | null = null;
  private seq = 0;
  private readonly pending = new Map<number, (r: Answer) => void>();

  /** open：开线程。new URL(...) 要原样写在调用处，打包工具才认得 */
  constructor(private readonly open: () => Worker) {}

  ask(req: Omit<Req, 'id'>): Promise<Answer> {
    const w = (this.worker ??= this.start());
    const id = ++this.seq;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      w.postMessage({ ...req, id });
    });
  }

  private start(): Worker {
    const w = this.open();
    w.onmessage = (e: MessageEvent<Answer & { id: number }>) => {
      const done = this.pending.get(e.data.id);
      this.pending.delete(e.data.id);
      done?.(e.data);
    };
    w.onerror = () => {
      if (this.worker === w) this.drop({ move: -1, failed: true });
    };
    return w;
  }

  private drop(answer: Answer): void {
    this.worker?.terminate();
    this.worker = null;
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const done of waiting) done(answer);
  }

  /** 放弃所有还在算的请求；闲着的线程留着 */
  cancel(): void {
    if (this.pending.size) this.drop({ move: -1, cancelled: true });
  }

  dispose(): void {
    this.drop({ move: -1, cancelled: true });
  }
}
