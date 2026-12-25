// 离线缓存（Service Worker）。构建时由 vite.config.ts 填入版本号和要预先缓存的文件，输出到 dist/sw.js。
// - 页面：先上网拿最新的，3 秒拿不到或断网就用缓存里的。
// - 带指纹的脚本、样式，纸纹、图标：先用缓存。
// - 字体：用到哪个存哪个（全部预存要 1MB 多，没必要）；换版本时清空重存。
// - 围棋电脑（KataGo 模型和推理引擎，约 8MB）、五子棋深度分析（Rapfi，约 11MB）：第一次用时才下载，存进单独的缓存，
//   换版本也不清（文件名带版本或指纹，换了内容名字就变），只删掉用不到的旧文件。
// - /relay（主页来问路的小页面）不经过这里。
// - /api/（联机、匹配）不经过这里，断网时页面自己会提示连不上。
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `qipan-${VERSION}`;
const RUNTIME = 'qipan-runtime';
const ENGINE = 'qipan-engine';
/** 同一样东西的新旧两版才互相替换：围棋和五子棋的 AI 各存各的 */
const kind = (path) => (path.startsWith('/models/') ? (path.match(/rapfi-[a-z]+/)?.[0] ?? 'kata') : path.includes('/rapfi') ? 'rapfi-wasm' : 'ort-wasm');
const isEngine = (path) => path.startsWith('/models/') || path.endsWith('.wasm');

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // 只留这一版和上一版：还开着的旧页面可能还要按需加载上一版的脚本（比如电脑对弈的线程）
      const names = (await caches.keys()).filter((n) => n.startsWith('qipan-') && n !== RUNTIME && n !== ENGINE);
      const old = names.filter((n) => n !== CACHE);
      for (const n of old.slice(0, -1)) await caches.delete(n);
      // 字体等按需缓存的文件可能换过内容，换版本时清掉重新存
      await caches.delete(RUNTIME);
      await self.clients.claim();
    })(),
  );
});

// 找不到的地址服务器会回首页（单页应用），刚更新时新文件也可能还没同步到：别把这张网页当成脚本、模型存下来
const isFile = (res) => res.ok && !(res.headers.get('content-type') ?? '').includes('text/html');

async function fromCache(req) {
  const hit = await caches.match(req, { ignoreSearch: true });
  return hit ?? null;
}

async function page(req) {
  // 不往缓存里写：首页那份安装时已经存好，其余页面断网时也用它打开（各页 HTML 只有标题、简介不同）
  const net = fetch(req);
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 3000));
  try {
    const res = await Promise.race([net, timeout]);
    if (res) return res;
  } catch {
    // 断网
  }
  const cached = await caches.match('/');
  if (cached) return cached;
  return net;
}

async function asset(req) {
  const hit = await fromCache(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (isFile(res)) {
    const copy = res.clone();
    caches.open(RUNTIME).then((c) => c.put(req, copy));
  }
  return res;
}

async function engine(event, path) {
  const req = event.request;
  const cache = await caches.open(ENGINE);
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (isFile(res)) {
    // 边下边交给页面（显示进度），下完再存；同类的旧文件（换过指纹的引擎）删掉，只留这一份
    const copy = res.clone();
    event.waitUntil(
      (async () => {
        await cache.put(req, copy);
        for (const k of await cache.keys()) {
          const p = new URL(k.url).pathname;
          if (p !== path && kind(p) === kind(path)) await cache.delete(k);
        }
      })(),
    );
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || /^\/relay(\.html)?$/.test(url.pathname)) return;
  if (req.mode === 'navigate') {
    event.respondWith(page(req));
    return;
  }
  if (isEngine(url.pathname)) {
    event.respondWith(engine(event, url.pathname));
    return;
  }
  event.respondWith(asset(req));
});
