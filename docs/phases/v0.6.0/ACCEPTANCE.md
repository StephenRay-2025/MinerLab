# v0.6.0 验收清单

- 阶段：v0.6.0 Paper Trading
- 状态：已验收（项目所有者确认）
- 依据：`ROADMAP.md` v0.6.0 完成定义、`ADR-0005`、`PLAN.md` 第 7 节
- 验收日期：2026-12-22

## 验收项

### 交易闭环

- [x] 账户、流水、订单、成交、仓位模型齐备；订单状态机 7 态含状态转换守卫。
- [x] CEX 订单簿穿价逐档撮合与 Solana AMM 报价+滑点撮合分开实现。
- [x] 手续费（maker/taker+flat）、滑点、流动性限制、部分成交纳入模拟。
- [x] 止损/止盈/超时/仓位限制风控生效。
- [x] 单 D1 事务完成锁余额→撮合→记账；ledger_entry 与 audit_log 追加式。

### 一致性与安全

- [x] 买卖、费用、余额、仓位、盈亏一致；对账 `cash == ledgerSum` 通过集成测试。
- [x] 重复任务不重复下单（client_order_id 幂等）；成交按 (order_id,trade_id) 去重。
- [x] 交易可重放（审计序列）；**不存在真实交易执行路径**。
- [x] SIM_ONLY 守卫有效（下单端点/API Key/私钥/签名/广播/Gateway 恒定阻断）。
- [x] 无 API Key、无私钥、无外部交易 Gateway。

### 工程与文档

- [x] typecheck / format / dry-run / Vitest（95 项）全绿。
- [x] `0006_paper_trading.sql` 迁移可执行且本地 D1 表齐全。
- [x] CHANGELOG、TEST_REPORT、KNOWN_ISSUES 已填写。
- [x] 项目所有者确认本阶段验收结论（2026-12-22）。
- [x] 创建 Git Tag `v0.6.0`（验收通过后）。

## 结论

实现层已满足 ROADMAP v0.6.0 完成定义与 ADR-0005 决策。项目所有者已于 2026-12-22 确认验收，并创建 Git Tag `v0.6.0`。已知问题以验收清单形式随版本接受，均不阻塞本阶段完成。
