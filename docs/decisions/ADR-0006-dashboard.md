# ADR-0006: Dashboard 采用 Pages/Worker 同仓 + 生成式类型客户端

- **状态**：已接受（Accepted）
- **日期**：2026-12-21
- **影响版本**：v0.7.0 Dashboard
- **决策者**：项目所有者（2026-12-22 确认接受）
- **相关 ADR**：ADR-0001（OpenAPI 契约来源）

## 1. 上下文（Context）

v0.7.0 需交付 Overview、Markets、Tokens、Token Detail、Signals、Portfolio、Trade History、System Health、Settings 页面，全部使用真实 API 数据，管理操作鉴权，支持桌面与移动端。冻结路线图要求：关键业务数据可查看、信号/风险/交易有追溯入口、参数修改受权限保护。v0.1.0 已确认生产文档页纳入 Access 保护，API 统一信封为 `{ok,data,meta}`，Dashboard 来源走 CORS 白名单。

## 2. 决策（Decision）

我们将采用 **Cloudflare Pages/Worker 同仓结构 + 由 OpenAPI 生成的类型化客户端**：

- 前端 Vite/React 位于 `apps/dashboard`，Worker 为 `apps/worker`；生产构建产物由 Pages 托管，API 走环境变量配置的 Base URL。
- API 客户端由 `pnpm schema` 导出的 `openapi.json` 通过 `@hey-api/openapi-ts` 生成，禁止手写重复类型；统一信封在客户端层解包，4xx 映射为可读文案、5xx 最多重试 3 次、fetch 失败显示离线提示。
- 管理页面沿用 Cloudflare Access + 生产文档页保护决策；生产 CORS 仅允许已配置的 Dashboard 域名，禁通配。
- 所有空状态明确标记「尚未接入」，不显示虚构余额、收益或已连接数据源。

## 3. 变更原因（Rationale）

- 调研（`cloudflare/templates`）确认 Vite/React 与 Worker 同仓、`main=worker/index.ts` + SPA fallback 是官方推荐结构。
- 生成式类型客户端打通前后端契约，避免 v0.1.0 计划中「禁止手写重复类型」被后续版本破坏。
- 官方模板的 Basic/timingSafe 鉴权与 `success:false` 错误态范式与本项目 Access 决策一致。

## 4. 后果（Consequences）

### 正面

- 契约变更在编译期暴露，前后端类型安全。
- 错误态、加载态、离线提示统一，管理操作受权限保护。

### 负面 / 代价

- 依赖生产域名确定后才能最终配置 CORS 与 Access（该决策在 v0.1.0 仍待确认）。
- 需维护 openapi.json 与生成客户端的同步（CI 已有 schema 一致性检查）。

## 5. 成本影响（Cost Impact）

- **不引入新增付费成本**。Pages 使用现有域名与免费额度；生成的客户端为构建期工具，无运行时费用。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.7.0 范围或阶段顺序，**否**。
- 与 v0.1.0 骨架：直接沿用其 `apps/dashboard` 结构、统一信封、Access 与 CORS 决策、CI schema 检查。
- 与 ADR-0001：OpenAPI 契约是客户端生成来源。

## 7. 回滚方案（Rollback）

- 触发条件：生成客户端与 API 契约长期不同步，或 Pages 部署额度受限。
- 回退步骤：可在构建期切换为手工类型化 fetch 封装（保持信封解包与错误处理层不变）；页面可按路由逐个下线。
- 数据兼容：前端不持有业务数据，回退不影响 D1 数据。

## 8. 备选方案（Alternatives Considered）

- **手写前端类型与请求**：否决——违反 v0.1.0「禁止手写重复类型」，契约漂移风险高。
- **Next.js / next-on-pages**：否决——该模板已归档，且增加运行时复杂度，与轻量目标不符。

## 9. 验收关联

v0.7.0 `TEST_REPORT.md` / `ACCEPTANCE.md`：关键业务数据可查看；信号/风险/交易有追溯入口；参数修改受权限保护；无伪造数据；CORS 与 Access 在生产生效。
