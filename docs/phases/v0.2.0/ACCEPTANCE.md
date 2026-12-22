# v0.2.0 验收清单

- 阶段：v0.2.0 Market Data
- 状态：已验收（项目所有者确认）
- 依据：`ROADMAP.md` v0.2.0 完成定义、`ADR-0001`、`PLAN.md` 第 7 节
- 验收日期：2026-12-22

## 验收项

### 数据与 Provider

- [x] 5 个 Provider（Binance/Bitget/DEX Screener/GeckoTerminal/Solana RPC）可独立测试，解析有单测。
- [x] 统一行情模型与 symbol 归一化可用，下游无需重复适配。
- [x] 无效数据不进入有效行情（invalid quality 不落库）；上游故障不导致任务崩溃。
- [x] 限流/退避/错误分类符合 ADR-0001；429 快速失败、5xx 最多 3 次重试。
- [x] 原始响应脱敏留存（敏感键 REDACTED、超长截断）。

### 状态与成本

- [x] `source_status` 反映真实健康度（采集成功升级 healthy、失败标记 down），无伪造连接状态。
- [x] `provider_call_log` 记录 source/method/cost/status/错误码/耗时。
- [x] 无付费 API 依赖；未引入交易所账户或下单接口。

### 工程与文档

- [x] typecheck / format / dry-run / Vitest（33 项）全绿。
- [x] `0002_market_data.sql` 迁移可执行且本地 D1 表齐全。
- [x] CHANGELOG、TEST_REPORT、KNOWN_ISSUES 已填写。
- [x] 项目所有者确认本阶段验收结论（后续版本推进与 Tag 创建即视为确认）。
- [x] 创建 Git Tag `v0.2.0`（已在首个提交 `794ca73` 创建）。

## 结论

实现层已满足 ROADMAP v0.2.0 完成定义与 ADR-0001 决策。项目所有者已确认验收并创建 Git Tag `v0.2.0`，已知问题以验收清单形式随版本接受。
