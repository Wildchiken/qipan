// 完整围棋的电脑线程：第一次用时下载 KataGo 模型（约 4MB）和推理引擎，之后在这个线程里一直留着。
// 想棋时界面不卡；取消（悔棋、换一盘）只是让搜索提前停，不用重新加载模型。

import * as ort from 'onnxruntime-web/wasm';
import { KOMI } from '../rules.ts';
import { Net, type RunModel } from './nn.ts';
import type { Color } from '../../game/rules.ts';
import type { LabResult, Ply } from '../../lab/state.ts';
import { analyzeLabGo, analyzeStep, chooseMove, estimate, statesOf, type Estimate, type FullLevel, type GoStep } from './engine.ts';

export const MODEL_URL = '/models/kata-b6c96.onnx';

export type KataRequest =
  | { id: number; type: 'move'; moves: number[]; size: number; level: FullLevel }
  | { id: number; type: 'estimate'; moves: number[]; size: number }
  /** 复盘：从第 from 手之后的局面一直估到终局，每估完一个送回一个 */
  | { id: number; type: 'analyze'; moves: number[]; size: number; from: number }
  /** AI 分析：任意局面，轮到 c 下 */
  | { id: number; type: 'lab'; plies: Ply[]; size: number; c: Color }
  | { id: number; type: 'cancel' };

export type KataResponse =
  | { id: number; type: 'progress'; loaded: number; total: number }
  | { id: number; type: 'move'; move: number; resign?: boolean; winProb?: number }
  | { id: number; type: 'estimate'; est: Estimate }
  | { id: number; type: 'step'; step: GoStep }
  | { id: number; type: 'lab'; result: LabResult }
  | { id: number; type: 'analyzed' }
  | { id: number; type: 'error'; message: string };

const scope = self as unknown as Worker;
let net: Promise<Net> | null = null;
let cancelledBefore = 0;

async function download(id: number): Promise<Uint8Array> {
  const res = await fetch(MODEL_URL);
  if (!res.ok || !res.body) throw new Error(`model ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 4_200_000;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  let last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    if (loaded - last > 150_000) {
      last = loaded;
      scope.postMessage({ id, type: 'progress', loaded, total } satisfies KataResponse);
    }
  }
  const out = new Uint8Array(loaded);
  let k = 0;
  for (const p of parts) {
    out.set(p, k);
    k += p.length;
  }
  return out;
}

function load(id: number): Promise<Net> {
  net ??= (async () => {
    ort.env.wasm.numThreads = 1;
    const bytes = await download(id);
    const sess = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const run: RunModel = async (spatial, global, scale, size) => {
      const o = await sess.run({
        spatial: new ort.Tensor('float32', spatial, [1, 22, size, size]),
        global: new ort.Tensor('float32', global, [1, 19]),
        scale: new ort.Tensor('float32', scale, [2]),
      });
      return {
        policy: o.policy.data as Float32Array,
        value: o.value.data as Float32Array,
        score: o.score.data as Float32Array,
        ownership: o.ownership.data as Float32Array,
      };
    };
    return new Net(run, KOMI);
  })();
  net.catch(() => (net = null));
  return net;
}

/** 让出一下线程，排在后面的消息（取消）才收得到 */
const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

scope.onmessage = async (ev: MessageEvent<KataRequest>) => {
  const req = ev.data;
  if (req.type === 'cancel') {
    cancelledBefore = req.id;
    return;
  }
  try {
    const n = await load(req.id);
    if (req.type === 'move') {
      const r = await chooseMove(n, req.moves, req.size, req.level, Math.random, () => cancelledBefore >= req.id);
      scope.postMessage({ id: req.id, type: 'move', move: r.move, resign: r.resign, winProb: r.winProb } satisfies KataResponse);
    } else if (req.type === 'analyze') {
      const states = statesOf(req.moves, req.size);
      for (let k = req.from; k < states.length; k++) {
        // 每个局面之间收一下消息：不然取消（再来一局）要等整盘看完才生效
        await breathe();
        if (cancelledBefore >= req.id) return;
        const step = await analyzeStep(n, states, req.moves, k);
        scope.postMessage({ id: req.id, type: 'step', step } satisfies KataResponse);
      }
      scope.postMessage({ id: req.id, type: 'analyzed' } satisfies KataResponse);
    } else if (req.type === 'lab') {
      const cancelled = () => cancelledBefore >= req.id;
      // 第一次载入模型时可能已经换了好几个局面：先收一下取消
      await breathe();
      if (!cancelled())
        await analyzeLabGo(n, req.plies, req.size, req.c, (result) => scope.postMessage({ id: req.id, type: 'lab', result } satisfies KataResponse), {
          visits: 800,
          timeMs: 6000,
          cancelled,
          breathe,
        });
      scope.postMessage({ id: req.id, type: 'analyzed' } satisfies KataResponse);
    } else {
      const est = await estimate(n, req.moves, req.size);
      scope.postMessage({ id: req.id, type: 'estimate', est } satisfies KataResponse);
    }
  } catch (e) {
    scope.postMessage({ id: req.id, type: 'error', message: String(e) } satisfies KataResponse);
  }
};
