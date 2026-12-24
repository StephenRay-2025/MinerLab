# MemeLab

Meme Coin 市场情报与模拟交易系统，运行在 Cloudflare（Workers + D1 + Pages）。

当前阶段：**v0.9.0 Hardening & Beta（Beta 观察起点）** — 已完成 v0.2.0–v0.9.0 全部实现与代码验收，纯模拟交易、无任何真实交易路径。Beta 观察 7–30 天待实际部署后执行，见 `docs/phases/v0.9.0/BETA_OBSERVATION.md`。

## 架构与技术栈

-   Monorepo（pnpm workspaces）：`apps/worker`（API + Cron）、`apps/dashboard`（Vite + React 18）、`packages/contracts`（Zod 统一契约）
-   Worker：Hono + Chanfana 2.8.3（OpenAPI 3.1 自动生成与请求校验）+ Zod
-   数据库：Cloudflare D1，迁移由 Wrangler 管理（内置 `d1_migrations`，当前 0001–0008）
-   前端契约：`@hey-api/openapi-ts` 由 `apps/worker/openapi.json` 生成类型客户端（构建期产物，CI 重生成）
-   测试：Vitest + `@cloudflare/vitest-pool-workers`（真实 Workers 运行环境 + 隔离 D1）；Dashboard 单测用 Vitest + jsdom

## 已确定的两项决策

1. **API 响应格式**：统一 MemeLab 信封，成功 `{ok:true,data,meta:{requestId}}`，失败 `{ok:false,error:{code,message,details},meta:{requestId}}`。Chanfana 的数字错误码映射为稳定字符串码（如 `7001 -> VALIDATION_ERROR`），不向客户端返回堆栈或内部信息。
2. **OpenAPI 文档页**：本地/预览公开（`/`、`/openapi.json`）；生产环境纳入 Cloudflare Access 保护，Worker 侧做纵深防御校验身份断言头。

## API 端点（16 路径，OpenAPI 3.1）

-   公开：`GET /health`（含加固摘要）、`GET /openapi.json`、`GET /`（文档页，生产受 Access 保护）
-   系统：`/api/v1/system/info`、`/api/v1/system/status`、`/api/v1/sources`、`/api/v1/hardening/status`、`/api/v1/incidents`
-   Dashboard 读取：`/api/v1/overview`、`/api/v1/markets/tickers`、`/api/v1/tokens`、`/api/v1/tokens/:tokenId`、`/api/v1/signals`、`/api/v1/portfolio`、`/api/v1/trades`、`/api/v1/risk/evaluations`
-   回测读取：`/api/v1/backtests`、`/api/v1/backtests/:runId`
-   全部 `/api/v1/*` 端点受管理鉴权保护；完整契约见 `apps/worker/openapi.json`

## 本地开发

```bash
pnpm install
pnpm cf-typegen            # 由 wrangler.jsonc 生成 Env 类型
pnpm --filter @memelab/worker seedLocalDb   # 应用本地 D1 迁移
pnpm dev                   # 本地 Worker（http://localhost:8787）
pnpm --filter @memelab/dashboard dev        # Dashboard（VITE_API_BASE_URL 指向 Worker）
```

## 验证

```bash
pnpm format:check          # Prettier
pnpm -r --if-present typecheck
pnpm test                  # dry-run + worker/dashboard 全部 Vitest
pnpm schema                # 导出 apps/worker/openapi.json（OpenAPI 3.1）
pnpm build:dashboard       # 前端构建
```

当前验证状态：format / typecheck / dry-run / schema / build 通过；**142 项用例全绿**（worker 137 + dashboard 5）。

## 部署前必做

完整占位配置替换清单见 `docs/ACCEPTANCE_SUMMARY.md` 附录，核心四项：

1. 用 `wrangler d1 create memelab-db` 的真实 ID 替换 `apps/worker/wrangler.jsonc` 中两处占位 `database_id`（顶层与 `env.production`）。
2. 将 `env.production.vars.ALLOWED_ORIGIN` 改为实际 Dashboard 域名，并配置 Dashboard 构建变量 `VITE_API_BASE_URL` 指向生产 Worker。
3. 为生产配置 Cloudflare Access（转发 `Cf-Access-Authenticated-User-Email`），保持 `ACCESS_ENABLED=true`、`DOCS_PROTECTED_IN_PROD=true`、`DEV_AUTH_BYPASS=false`；同步 `APP_VERSION` 为当前 Tag。
4. 远程迁移：`pnpm --filter @memelab/worker migrate:remote`；然后 `pnpm cf-typegen` 刷新生成类型。
5. 配置外部调度器与出口采集（ADR-0009 / ADR-0010）：Worker 设置 Secret `TRIGGER_SECRET`（≥16 字符）；GitHub 仓库设置 `Secrets.MEMELAB_TRIGGER_SECRET`（同值）与 `Variables.MEMELAB_WORKER_URL`（Worker 根 URL）。`.github/workflows/scheduler.yml` 以 HMAC 签名调用 `POST /api/internal/trigger` 触发任务，并由 `egress:collect` 在 Actions 出口采集被封源后签名回推 `POST /api/internal/ingest`；市场采集频率为 5 分钟（GitHub Actions 最小可靠间隔）。可在 Actions 页手动运行 `egress-probe` 获取出口可达性矩阵。详见 `docs/operations/RUNBOOK.md`。

## 文档索引

-   冻结路线图：`ROADMAP.md`
-   各版本验收结论汇总：`docs/ACCEPTANCE_SUMMARY.md`
-   后续版本开发方向：`docs/DEVELOPMENT_DIRECTIONS_v0.2_v0.9.md`
-   架构决策记录：`docs/decisions/README.md`（ADR-0001 ～ ADR-0008，均已接受）
-   阶段文档：`docs/phases/v0.2.0/` ～ `docs/phases/v0.9.0/`
-   运维文档：`docs/operations/`（RUNBOOK / SECURITY_REVIEW / BACKUP_RESTORE）
-   Beta 预检与观察：`docs/phases/v0.9.0/BETA_PREFLIGHT.md`、`BETA_OBSERVATION.md`
