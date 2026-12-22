import { defineConfig } from "@hey-api/openapi-ts";

/**
 * 由 apps/worker/openapi.json 生成类型化客户端（v0.7.0 / ADR-0006）。
 * 禁止手写重复类型；契约变更先 `pnpm schema` 再 `pnpm --filter @memelab/dashboard generate:api`。
 */
export default defineConfig({
  input: "../worker/openapi.json",
  output: {
    path: "src/lib/api/generated",
    indexFile: true,
  },
  plugins: [
    "@hey-api/typescript",
    "@hey-api/sdk",
    {
      name: "@hey-api/client-fetch",
      bundle: true,
    },
  ],
});
