// 离线缓存（Service Worker）。构建时由 vite.config.ts 填入版本号和要预先缓存的文件，输出到 dist/sw.js。
// - 页面：先上网拿最新的，3 秒拿不到或断网就用缓存里的。
// - 带指纹的脚本、样式，纸纹、图标：先用缓存。
// - 字体：用到哪个存哪个（全部预存要 1MB 多，没必要）；换版本时清空重存。
// - /api/（联机、匹配）不经过这里，断网时页面自己会提示连不上。
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `qipan-${VERSION}`;
const RUNTIME = 'qipan-runtime';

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
      const names = (await caches.keys()).filter((n) => n.startsWith('qipan-') && n !== RUNTIME);
      const old = names.filter((n) => n !== CACHE);
      for (const n of old.slice(0, -1)) await caches.delete(n);
      // 字体等按需缓存的文件可能换过内容，换版本时清掉重新存
      await caches.delete(RUNTIME);
      await self.clients.claim();
    })(),
  );
});

async function fromCache(req) {
  const hit = await caches.match(req, { ignoreSearch: true });
  return hit ?? null;
}

async function page(req) {
  const net = fetch(req).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put('/', copy));
    }
    return res;
  });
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
  if (res.ok) {
    const copy = res.clone();
    caches.open(RUNTIME).then((c) => c.put(req, copy));
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (req.mode === 'navigate') {
    event.respondWith(page(req));
    return;
  }
  event.respondWith(asset(req));
});
