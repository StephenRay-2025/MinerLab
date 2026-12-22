# v0.7.0 变更记录

## 2026-12-22 — Dashboard 实施完成

### Worker 侧（为 Dashboard 补齐真实数据端点）

- `repositories/dashboard.ts`：集中查询仓储（tickers/tokens/token detail/signals/orders/risk/acct/overview 统计），端点不直接拼 SQL，无数据返回空数组/null 不伪造。
- `endpoints/dashboard.ts`：8 个 Chanfana OpenAPIRoute + Zod 响应契约（overview、markets/tickers、tokens、tokens/:tokenId、signals、portfolio、trades、risk/evaluations）。
- `index.ts`：注册 8 个新端点，沿用 `/api/v1/*` 统一鉴权；openapi.json 从 4 路径增至 12 路径。

### Dashboard 侧

- `apps/dashboard` 工程：Vite 6 + React 18 + TypeScript + react-router-dom 6。
- `openapi-ts.config.ts`：由 `apps/worker/openapi.json` 通过 `@hey-api/openapi-ts` v0.99 生成类型化客户端与 SDK（`src/lib/api/generated/`，纳入 gitignore，CI 构建期重生成）。
- `lib/api/envelope.ts`：统一信封解包、错误码→可读文案映射、仅 5xx 重试、离线提示。
- `lib/api/client.ts`：配置生成 client 的 base URL（`VITE_API_BASE_URL`），包装 SDK 调用（5xx 最多重试 3 次、4xx 不重试），返回类型由生成契约 `Payload<Responses>` 推导，不手写重复类型。
- `hooks/useApi.ts` + `components/States.tsx`：加载/错误/离线/空态统一组件；空态明确「尚未接入」，不伪造数据。
- 九类页面：Overview、Markets、Tokens、Token Detail（含池与风险追溯）、Signals（快照追溯）、Portfolio、Trade History、System Health、Settings（受保护）。
- 响应式布局：桌面侧栏 + 移动顶部导航；深色主题样式。

### 工程与 CI

- 根 package.json 新增 `generate:api` / `build:dashboard`，`test` 串联 worker + dashboard。
- CI 新增「生成 API 客户端」与「构建 Dashboard」步骤，确保契约在构建期同步。
- 前端单测 5 项（信封解包、错误映射、重试策略、离线提示）。

决策依据：`ADR-0006`（已接受）。本阶段未改变冻结路线图范围。
