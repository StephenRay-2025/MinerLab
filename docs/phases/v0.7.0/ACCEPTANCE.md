# v0.7.0 验收清单

- 阶段：v0.7.0 Dashboard
- 状态：已验收（项目所有者确认）
- 依据：`ROADMAP.md` v0.7.0 完成定义、`ADR-0006`、`PLAN.md` 第 7 节
- 验收日期：2026-12-22

## 验收项

### 页面与数据

- [x] 九类页面交付：Overview、Markets、Tokens、Token Detail、Signals、Portfolio、Trade History、System Health、Settings。
- [x] 全部使用真实 API 数据（Worker 新增 8 个读取端点，均由 D1 查询）；无伪造数据，空态标记「尚未接入」。
- [x] Token Detail 含池与风险追溯；Signals 含快照追溯；Trades 展示模拟订单历史。

### 契约与集成

- [x] API 客户端由 openapi.json 生成（@hey-api/openapi-ts），禁止手写重复类型。
- [x] 统一信封解包；4xx 可读文案、5xx 最多重试 3 次、fetch 失败离线提示；加载/错误/空态齐备。
- [x] 生成客户端纳入 gitignore，CI 构建期由 schema 重生成，契约漂移在编译期暴露。
- [x] Base URL 走环境变量 `VITE_API_BASE_URL`；生产 CORS 仅允许已配置域名（沿用 v0.1.0 决策）。

### 鉴权与布局

- [x] 管理接口沿用 Cloudflare Access 与生产文档页保护决策；Settings 页面展示受保护状态。
- [x] 桌面侧栏 + 移动顶部导航响应式布局；关键数据表格可查看。

### 工程与文档

- [x] typecheck（前后端）/ format / dry-run / Vitest（worker 95 + dashboard 5）/ Dashboard build 全绿。
- [x] 12 个 API 端点启动冒烟 200，统一信封正确。
- [x] CHANGELOG、TEST_REPORT、KNOWN_ISSUES 已填写。
- [x] 项目所有者确认本阶段验收结论（2026-12-22）。
- [x] 创建 Git Tag `v0.7.0`（验收通过后）。

## 结论

实现层已满足 ROADMAP v0.7.0 完成定义与 ADR-0006 决策。项目所有者已于 2026-12-22 确认验收，并创建 Git Tag `v0.7.0`。已知问题以验收清单形式随版本接受，均不阻塞本阶段完成。
