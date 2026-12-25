// 深度分析的后台线程：第一次用时下载 Rapfi（程序约 0.7 MB，棋力数据约 10 MB），之后从本机读。
// 眼前这个局面先算；空下来再把整盘曲线算细。换了局面，手上这一小段（最多 0.9 秒）算完就转过去。

import { BLACK, SIZE, type Color } from '../../game/rules.ts';
import { gomokuFive, nextColor, type LabResult, type Ply } from '../state.ts';
import { Rapfi } from './engine.ts';
import wasmUrl from './rapfi.wasm?url';

export type DeepRequest = { type: 'lab'; id: number; plies: Ply[]; c: Color } | { type: 'curve'; id: number; plies: Ply[]; base: number } | { type: 'stop-curve' };
export type DeepResponse =
  | { type: 'progress'; p: number }
  | { type: 'ready' }
  | { type: 'lab'; id: number; r: LabResult }
  | { type: 'curve'; id: number; k: number; black: number }
  | { type: 'error'; message: string };

const scope = self as unknown as Worker;
const send = (m: DeepResponse) => scope.postMessage(m);
/** 曲线上每个局面想多久 */
const CURVE_MS = 150;

async function get(url: string, onBytes?: (n: number, total: number) => void): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok || !res.body || (res.headers.get('content-type') ?? '').includes('text/html')) throw new Error(`${url} ${res.status}`);
  if (!onBytes) return new Uint8Array(await res.arrayBuffer());
  const total = Number(res.headers.get('content-length')) || 10_030_398;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.length;
    onBytes(n, total);
  }
  const out = new Uint8Array(n);
  let k = 0;
  for (const p of parts) {
    out.set(p, k);
    k += p.length;
  }
  return out;
}

let lab: Extract<DeepRequest, { type: 'lab' }> | null = null;
let curve: Extract<DeepRequest, { type: 'curve' }> | null = null;
let wake: () => void = () => undefined;
const breathe = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

scope.onmessage = (e: MessageEvent<DeepRequest>) => {
  const m = e.data;
  if (m.type === 'lab') lab = m;
  else if (m.type === 'curve') curve = m;
  else curve = null;
  wake();
};

async function main(): Promise<void> {
  let shown = 0;
  const [wasm, base, free] = await Promise.all([
    get(wasmUrl),
    get('/models/rapfi-base.bin'),
    get('/models/rapfi-free.bin', (n, total) => {
      const p = Math.min(1, n / total);
      if (p - shown < 0.01) return;
      shown = p;
      send({ type: 'progress', p });
    }),
  ]);
  const ai = await Rapfi.load({ wasm: wasm.buffer as ArrayBuffer, base, free });
  send({ type: 'ready' });
  let k = 0;
  let of: typeof curve = null;
  for (;;) {
    await breathe();
    if (lab) {
      const job = lab;
      await ai.lab(job.plies, job.c, (r) => send({ type: 'lab', id: job.id, r }), async () => (await breathe(), lab === job));
      if (lab === job) lab = null;
    } else if (curve) {
      const job = curve;
      if (of !== job) [of, k] = [job, job.base];
      const at = job.plies.slice(0, k);
      const five = gomokuFive(at);
      const c = job.plies[k]?.c ?? nextColor(at, 'turn');
      const p = five ? (five.c === BLACK ? 1 : 0) : at.length >= SIZE * SIZE ? 0.5 : ai.black(at, c, CURVE_MS);
      send({ type: 'curve', id: job.id, k, black: p });
      if (++k > job.plies.length && curve === job) curve = null;
    } else await new Promise<void>((r) => (wake = r));
  }
}

main().catch((e: unknown) => send({ type: 'error', message: String(e) }));
