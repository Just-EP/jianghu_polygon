import { defineConfig } from "vite";

// 开发时把 /api 代理到本机的 Node 服务（生产由 nginx 反代）
export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8788",
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist",
    assetsDir: "assets",
  },
});
