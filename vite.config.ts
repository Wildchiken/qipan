import { defineConfig } from 'vite';

// 开发时 `npm run dev` 只跑前端；联机功能要用 `npm run cf:dev`（构建后由 wrangler 在本机同时跑前端和对局服务器）。
// 如果同时开着 wrangler dev（8787 端口），这里把 /api 转过去，前端热更新也能联机。
export default defineConfig({
  server: {
    proxy: {
      '/api': { target: 'http://127.0.0.1:8787', ws: true },
    },
  },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true },
});
