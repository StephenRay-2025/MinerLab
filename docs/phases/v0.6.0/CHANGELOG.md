# v0.6.0 变更记录

## 2026-12-22 — Paper Trading 实施完成

- `packages/contracts/src/trading.ts`：新增模拟交易契约（订单状态 7 态、账户/流水/订单/成交/仓位/审计模型、RiskLimits、状态转换守卫 canTransition/assertTransition、SIM_ONLY 标记）。
- `migrations/0006_paper_trading.sql`：sim_account/ledger_entry/sim_order/fill/position/audit_log 六表与索引；client_order_id 与 (order_id,trade_id) 唯一。
- `trading/sim-guard.ts`：SIM_ONLY 代码级守卫——assertSimulationOnly 恒定抛错、BLOCKED_CAPABILITIES 黑名单（下单端点/API Key/私钥/签名/广播/Gateway）、guardCapability 阻断真实交易意图。
- `trading/matching.ts`：CEX 订单簿穿价逐档撮合 与 Solana AMM 报价+滑点撮合分开实现；手续费 maker/taker+flat、滑点、流动性限制（10% 池上限）、部分成交；风控判定（止损/止盈/超时/仓位限制）。
- `repositories/trading.ts`：账户/流水/订单/成交/仓位/审计 D1 读写，ledgerStmt/auditStmt 供事务批用。
- `services/trading-service.ts`：单 D1 事务「预算校验→风控→锁余额→模拟撮合→记账(流水/仓位/订单/审计)」；client_order_id 幂等；对账 reconcileAccount；审计重放 replayAudit；账户快照。
- 测试：新增 trading 单测（13 项：SIM_ONLY 守卫、状态机、CEX/AMM 撮合、费用滑点、风控）与真实 D1 集成测试（5 项：买卖一致性、幂等、卖出实现盈亏、现金不足、AMM）；合计 15 文件 95 用例通过。

决策依据：`ADR-0005`（已接受）。本阶段未改变冻结路线图范围。
