# MemeLab

Meme Coin 市场情报与模拟交易系统，运行在 Cloudflare（Workers + D1 + Pages）。

当前阶段：**v0.1.0 Foundation（骨架已搭建）** — 仅建立工程底座，不接入任何市场数据、钱包或真实交易。

## 架构与技术栈

-   Monorepo（pnpm workspaces）：`apps/worker`（API）、`apps/dashboard`（后续）、`packages/*`
-   Worker：Hono + Chanfana 2.8.3（OpenAPI 3.1 自动生成与请求校验）+ Zod
-   数据库：Cloudflare D1，迁移由 Wrangler 管理（内置 `d1_migrations` 表）
-   测试：Vitest + `@cloudflare/vitest-pool-workers`（真实 Workers 运行环境 + 隔离 D1）

## 已确定的两项决策

1. **API 响应格式**：统一 MemeLab 信封，成功 `{ok:true,data,meta:{requestId}}`，失败 `{ok:false,error:{code,message,details},meta:{requestId}}`。Chanfana 的数字错误码映射为稳定字符串码（如 `7001 -> VALIDATION_ERROR`），不向客户端返回堆栈或内部信息。
2. **OpenAPI 文档页**：本地/预览公开（`/`、`/openapi.json`）；生产环境纳入 Cloudflare Access 保护，Worker 侧做纵深防御校验身份断言头。

## API 端点

-   `GET /health`（公开）— 存活检查
-   `GET /api/v1/system/info`（管理）— 版本与环境
-   `GET /api/v1/system/status`（管理）— D1 / Cron 真实状态
-   `GET /api/v1/sources`（管理）— 数据源配置状态（初始均为 `not_configured`）
-   `GET /openapi.json`、`GET /` — OpenAPI 3.1 契约与文档页

## 本地开发

```bash
pnpm install
pnpm cf-typegen            # 由 wrangler.jsonc 生成 Env 类型
pnpm --filter @memelab/worker seedLocalDb   # 应用本地 D1 迁移
pnpm dev                   # 本地 Worker（http://localhost:8787）
```

## 验证

```bash
pnpm format:check          # Prettier
pnpm -r --if-present typecheck
pnpm test                  # wrangler deploy --dry-run + Vitest（含隔离 D1 集成测试）
pnpm schema                # 导出 apps/worker/openapi.json（OpenAPI 3.1）
```

当前验证状态：format / typecheck / dry-run 通过；15 项测试全部通过。

## 部署前必做

-   用 `wrangler d1 create memelab-db` 的真实 ID 替换 `apps/worker/wrangler.jsonc` 中的占位 `database_id`（含 `env.production`）。
-   将 `env.production.vars.ALLOWED_ORIGIN` 改为实际 Dashboard 域名。
-   为生产配置 Cloudflare Access，并保持 `ACCESS_ENABLED=true`、`DOCS_PROTECTED_IN_PROD=true`、`DEV_AUTH_BYPASS=false`。
-   迁移远程应用：`pnpm --filter @memelab/worker migrate:remote`（部署脚本 `predeploy` 亦会执行）。

详细范围、任务拆分与验收清单见 `MemeLab_v0.1.0_Development_Plan.md`；冻结路线图见 `ROADMAP.md`。
