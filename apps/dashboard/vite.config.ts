import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** API Base URL 走环境变量（VITE_ 前缀由 Vite 注入）；生产同域托管，默认走相对路径。 */
export default defineConfig({
  base: "/dashboard/",
  plugins: [react()],
  build: {
    // 输出到 dist/dashboard/，使 Workers 静态资产在 /dashboard/* 前缀下命中（与 base 对齐）。
    outDir: "dist/dashboard",
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    proxy: {
      "/api": {
        target: process.env.VITE_API_BASE_URL ?? "http://localhost:8787",
        changeOrigin: true,
      },
    },
  },
});
