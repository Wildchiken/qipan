import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { extraFiles } from './scripts/pages.ts';

// 构建完成后先写各页自己的 HTML、站点地图（见 scripts/pages.ts），再生成离线缓存的 Service Worker（模板在 scripts/sw.js）：
// 预先缓存页面、脚本、样式、纸纹和图标；字体按需缓存；版本号取这些文件内容的哈希。
function offline(): Plugin {
  let outDir = 'dist';
  return {
    name: 'qipan-offline',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    closeBundle() {
      // 画山的后台线程：index.html 里一打开就启动它，这里填上带指纹的文件名
      const ink = readdirSync(join(outDir, 'assets')).filter((f) => /^worker-.*\.js$/.test(f) && readFileSync(join(outDir, 'assets', `${f}.map`), 'utf8').includes('ink/worker.ts'));
      const home = readFileSync(join(outDir, 'index.html'), 'utf8');
      if (ink.length !== 1 || !home.includes('%INK_WORKER%')) throw new Error('找不到画山的线程，或 index.html 里放它的位置');
      writeFileSync(join(outDir, 'index.html'), home.replace('%INK_WORKER%', `/assets/${ink[0]}`));
      const extra = extraFiles(readFileSync(join(outDir, 'index.html'), 'utf8'));
      for (const [f, text] of Object.entries(extra)) {
        mkdirSync(dirname(join(outDir, f)), { recursive: true });
        writeFileSync(join(outDir, f), text);
      }
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const n of readdirSync(dir)) {
          const p = join(dir, n);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(outDir, p).split('\\').join('/'));
        }
      };
      walk(outDir);
      const pre = files
        .filter((f) => !f.endsWith('.map') && !(f in extra) && f !== 'sw.js' && f !== 'relay.html' && f !== '_headers' && f !== 'og.jpg' && !/^fonts\/.*\.woff2$/.test(f) && f !== 'fonts/OFL.txt' && !f.endsWith('.wasm') && !f.startsWith('models/'))
        .sort();
      const hash = createHash('sha256');
      for (const f of pre) hash.update(f).update(readFileSync(join(outDir, f)));
      const list = ['/', ...pre.filter((f) => f !== 'index.html').map((f) => `/${f}`)];
      const sw = readFileSync('scripts/sw.js', 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__PRECACHE__', JSON.stringify(list));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

// 样式表从 <head> 挪到第一帧要画的东西后面：浏览器不用等它就能先画出纸色和主页交过来的那颗子（index.html 的 .relay）。
// 它仍在页面内容和 #peak 前面，所以不会先闪一下没样式的字。
function firstPaint(): Plugin {
  return {
    name: 'qipan-first-paint',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { filename }) {
        if (!filename.endsWith('/index.html')) return html;
        const links = html.match(/^\s*<link rel="stylesheet"[^>]*>\n/gm) ?? [];
        const mark = /^\s*<!-- 样式表放在这里[^\n]*\n/m;
        if (!links.length || !mark.test(html)) throw new Error('index.html 里找不到样式表或放它的位置');
        for (const l of links) html = html.replace(l, '');
        return html.replace(mark, () => links.join(''));
      },
    },
  };
}

// 开发时 `npm run dev` 只跑前端；联机功能要用 `npm run cf:dev`（构建后由 wrangler 在本机同时跑前端和对局服务器）。
// 如果同时开着 wrangler dev（8787 端口），这里把 /api 转过去，前端热更新也能联机。
export default defineConfig({
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', ws: true },
    },
  },
  worker: { format: 'es' },
  // relay.html：Mostone 主页点进来之前先问路的小页面（src/relay-page.ts）
  build: { target: 'es2022', sourcemap: true, rollupOptions: { input: { index: 'index.html', relay: 'relay.html' } } },
  plugins: [firstPaint(), offline()],
});
