# MemeLab v0.7.0 — Dashboard 阶段计划

- 阶段：v0.7.0 Dashboard
- 状态：已实施（待验收）
- 基线：`ROADMAP.md`（冻结版）、`ADR-0006`（已接受）
- 上游依赖：v0.2.0–v0.6.0 全部业务 API
- 交易安全边界：只展示真实数据；参数修改受权限保护；无虚构数据

## 1. 阶段目标

交付可视化管理 Dashboard，覆盖九类页面，全部使用真实 API 数据，具备鉴权、加载/错误/离线态、桌面与移动端布局，信号/风险/交易可追溯。

## 2. 范围

### 必须交付（P0）

1.  九类页面：Overview、Markets、Tokens、Token Detail、Signals、Portfolio、Trade History、System Health、Settings。
2.  Pages/Worker 同仓结构；API Base URL 走环境变量；生产 CORS 仅允许已配置域名。
3.  由 `openapi.json` 生成的类型化 API 客户端（`@hey-api/openapi-ts`），禁止手写重复类型。
4.  统一信封解包；4xx 可读文案、5xx 最多重试 3 次、fetch 失败离线提示；加载态与空态。
5.  Cloudflare Access + 生产文档页保护；管理操作鉴权。
6.  桌面与移动端响应式布局；信号/风险/交易追溯入口。
7.  前端构建与集成测试。

### 可选交付（P1）

- 主题/密度偏好（本地存储）。
- 关键指标的轻量图表。

### 明确不做（Out of Scope）

- 演示数据/伪造余额收益；独立的鉴权体系（沿用 Access）；移动端原生 App。

## 3. 架构决策（依据 ADR-0006）

- Pages/Worker 同仓 + 生成式类型客户端，打通前后端契约。
- 沿用 v0.1.0 已确认的统一信封与文档页 Access 决策；生产域名确定后配置 CORS/Access。

## 4. 数据模型增量

- 无核心业务表，复用前序版本数据；可选 `dashboard_preference`。

## 5. 任务拆分与顺序

---

序 ID 任务 依赖 完成证据

---

1 U001 前后端结构与构建配置 v0.1.0 骨架 Pages/Worker 构建通过
2 U002 生成式类型客户端与信封解包 U001、schema typecheck + 客户端产物
3 U003 Overview / System Health 页面 U002 页面 + 真实数据联调
4 U004 Markets / Tokens / Token Detail U002 页面 + 追溯入口测试
5 U005 Signals 页面 U002、v0.5.0 页面 + 信号追溯测试
6 U006 Portfolio / Trade History U002、v0.6.0 页面 + 账本联调
7 U007 Settings（受保护）与鉴权 U002 未授权访问被拒绝
8 U008 响应式 / 错误态 / 空态 / 离线 U003–U007 状态覆盖测试
9 U009 集成测试与文档验收 全部 构建 + ACCEPTANCE

---

## 6. 测试计划

- 单元：信封解包、错误映射、重试策略、离线提示、格式化。
- 集成：关键页面真实数据联调；未授权访问被拒；空态无伪造数据；桌面/移动布局。
- 构建：`format:check`、前后端 typecheck、dry-run、Vitest 全绿、Dashboard build。

## 7. 验收清单

- [ ] 九类页面交付，关键业务数据可查看。
- [ ] 信号/风险/交易有追溯入口；参数修改受权限保护。
- [ ] 无伪造数据；加载/错误/离线/空态齐备；响应式可用。
- [ ] CORS/Access 在生产生效；类型客户端由 schema 生成。
- [ ] 文档五件套与 Git Tag `v0.7.0`（验收通过后）完成。

## 8. 成本与安全约束

零新增付费成本；生产域名与 Access 未确认前不假定生产资源就绪；不引入独立鉴权凭据存储。
