# v0.9.0 安全审查

- 日期：2026-12-22
- 范围：Worker 源码、D1 迁移、Wrangler 配置、Root/Worker 依赖清单
- 方法：使用 ripgrep（Grep 工具）对下列命令逐项执行并记录命中；**结论基于实际检索结果**，未执行项明确标注。
- 总体结论：代码层红线通过；生产域名与数据库 ID 仍为占位值，须在部署前替换。

## 1. 无真实交易路径（`assertSimulationOnly` 守卫）

检查命令：

```bash
rg -n "assertSimulationOnly|BLOCKED_CAPABILITIES|guardCapability" apps/worker/src
```

实际命中：

- `apps/worker/src/trading/sim-guard.ts:21` 定义 `assertSimulationOnly`，恒定抛错。
- `apps/worker/src/trading/sim-guard.ts:26` 定义 `BLOCKED_CAPABILITIES` 黑名单（下单/API Key/私钥/签名/广播/网关）。
- `apps/worker/src/trading/sim-guard.ts:38-40` `guardCapability` 命中黑名单即调用守卫。

结论：通过。真实交易能力在运行时被恒定抛错阻断；v0.9.0 新增代码未新增下单、签名或广播路径。注意这是静态源码审查，线上运行仍需由 Beta 观察与日志复核。

## 2. 无私钥 / API Secret 入库

检查命令：

```bash
rg -n -i "privateKey|apiSecret|API_SECRET|api_key|wallet_private|secret_key|seed_phrase" apps/worker/src apps/worker/migrations
```

实际命中：

- `apps/worker/src/trading/sim-guard.ts:28-29`：仅黑名单字符串字面量 `exchange_api_key` / `wallet_private_key`。
- `apps/worker/src/providers/sanitize.ts:6`：脱敏正则，用于过滤敏感键名。
- `apps/worker/migrations/`：无命中。

结论：通过。0008 迁移与加固契约均无密钥字段；`incident_log` 文案经 `sanitizeMessage()` 去除 Bearer / sk- / api_key= 等模式后才落库。

## 3. 无未经批准的付费依赖

检查命令：

```bash
rg -n -i "DurableObject|durable_objects|kv_namespaces|vectorize|hyperdrive|paid|billing" apps/worker/wrangler.jsonc
cat package.json apps/worker/package.json
```

实际命中：无。Wrangler 仅声明 D1 绑定与 `observability.enabled`；依赖仅 `zod` / `hono` / `chanfana` 与开发期 TypeScript、Prettier、Vitest、Wrangler。

结论：通过。未引入 Durable Object / KV / 付费服务，符合 ADR-0008 零新增成本。注意生产 `database_id` 为占位 UUID，部署前必须替换（非成本项）。

## 4. CORS 显式来源

检查命令：

```bash
rg -n "origin:|allowMethods|ALLOWED_ORIGIN" apps/worker/src/middleware/cors.ts
```

实际命中：

- `apps/worker/src/middleware/cors.ts:11-13`：回调仅返回等于 `env.ALLOWED_ORIGIN` 的来源，否则返回空串；无 `*`。
- `apps/worker/src/middleware/cors.ts:15`：仅允许 `GET` / `OPTIONS`。

结论：通过（带部署前置条件）。生产 `ALLOWED_ORIGIN` 当前为 `https://dashboard.example.com` 占位值，须由所有者替换为实际域名。

## 5. 生产 Access 保护

检查命令：

```bash
rg -n "requireManagementAuth|requireDocsAccess|ACCESS_ENABLED|DEV_AUTH_BYPASS" apps/worker/src
```

实际命中：

- `apps/worker/src/index.ts:39` 对 `/`、`/openapi.json`、`/openapi.yaml` 应用 `requireDocsAccess`。
- `apps/worker/src/index.ts:44` 对 `/api/v1/*` 应用 `requireManagementAuth`。
- `apps/worker/src/middleware/auth.ts:31-39`：生产要求 `ACCESS_ENABLED=true` 且存在 `Cf-Access-Authenticated-User-Email`；生产忽略 `DEV_AUTH_BYPASS`。
- `apps/worker/wrangler.jsonc:39-41`：生产 `ACCESS_ENABLED=true`、`DEV_AUTH_BYPASS=false`、`DOCS_PROTECTED_IN_PROD=true`。

结论：通过。`/health` 按设计公开，只返回非敏感状态摘要；新增 `/api/v1/hardening/status`、`/api/v1/incidents` 落在 `/api/v1/*` 保护范围内。

## 6. 统一错误不泄露堆栈

检查命令：

```bash
rg -n "stack|console.error|Internal Error" apps/worker/src/middleware
```

实际命中：

- `apps/worker/src/middleware/error-handler.ts:66-78`：日志仅记录错误类型与最长 300 字符摘要，不输出堆栈或请求体。
- `apps/worker/src/middleware/error-handler.ts:111`：5xx 统一收敛为 `Internal Error`。
- 未出现 `.stack` 输出或原始响应体回传。

结论：通过。统一 `{ok,error,meta.requestId}` 信封；`/health` 异常时降级为 `degraded`，不返回错误细节。

## 审查缺口

- 未做生产环境动态渗透测试与 Access 实际策略验证（需真实域名与授权）。
- 未执行远程 D1 备份恢复演练；见 `KNOWN_ISSUES.md` K05。
