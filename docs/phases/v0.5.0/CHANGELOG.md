# v0.5.0 变更记录

## 2026-12-22 — Scoring & Signals 实施完成

- `packages/contracts/src/signals.ts`：新增评分信号契约（signalAction/direction、IndicatorValue、FeatureSnapshot、ScoreComponent、ScoreResult、StrategyWeights、Signal、RejectReason、SignalOutcome、StrategyContract 接口；DEFAULT_WEIGHTS/DEFAULT_STRATEGY_VERSION）。
- `migrations/0005_signals.sql`：strategy_version/feature_snapshot/score_evaluation/signal/reject_reason/signal_outcome 六表与索引；signal 按 dedupe_key 唯一去重。
- `repositories/signals.ts`：权重版本加载、快照/评分/信号/拒绝原因/影子表现落库、getSignalTrace 追溯。
- `strategy/feature-adapter.ts`：CEX/Solana 市场专用特征适配（纯函数）；Solana 无价差用中立值不臆造；riskVerdict→安全度保守映射。
- `strategy/ring-score.ts`：Ring Score 加权评分（可解释分量）；Confidence=证据一致性（覆盖度/同意度/完整度加权），明确声明「不是上涨概率」。
- `strategy/default-strategy.ts`：三阶段策略接口纯函数实现（populateIndicators / populateEntryTrend / populateExitTrend）。
- `services/signal-service.ts`：信号流水线（快照→评分→三阶段信号→风险闸门/confirm/去重→拒绝原因→影子表现）；**REJECT 标的禁止产生任何买卖信号**。
- `scheduler/signal-cron.ts` + `index.ts`：新增 `*/20 * * * *` 影子信号 Cron，批次上限 5，写 job_runs，无交易副作用。
- 测试：新增 signals 单测（11 项）与 signal-service 真实 D1 集成测试（5 项：追溯、REJECT 禁买、去重、confirm 闸门、可复现）；合计 13 文件 77 用例通过。

决策依据：`ADR-0004`（已接受）。本阶段未改变冻结路线图范围。
