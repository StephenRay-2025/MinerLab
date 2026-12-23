import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

const workerRoot = path.join(import.meta.dirname, "..");
const migrationsPath = path.join(workerRoot, "migrations");
const migrations = await readD1Migrations(migrationsPath);
const wranglerConfigPath = path.join(workerRoot, "wrangler.jsonc");

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: {
        configPath: wranglerConfigPath,
      },
      miniflare: {
        compatibilityFlags: ["experimental", "nodejs_compat"],
        bindings: {
          MIGRATIONS: migrations,
          // 测试环境：本地、无 Access、显式允许 dev 绕过。
          ENVIRONMENT: "local",
          ALLOWED_ORIGIN: "http://localhost:5173",
          APP_VERSION: "0.1.0-foundation",
          ACCESS_ENABLED: "false",
          DEV_AUTH_BYPASS: "true",
          DOCS_PROTECTED_IN_PROD: "false",
          // 触发端点测试密钥（仅测试环境，非生产密钥）。
          TRIGGER_SECRET: "test-trigger-secret-0123456789",
        },
      },
    }),
  ],
  esbuild: {
    target: "esnext",
  },
  test: {
    setupFiles: [path.join(import.meta.dirname, "apply-migrations.ts")],
    include: ["tests/integration/**/*.test.ts", "tests/unit/**/*.test.ts"],
  },
});
