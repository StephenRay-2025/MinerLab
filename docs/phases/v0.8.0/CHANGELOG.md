# v0.8.0 变更记录

## 2026-12-22 — Backtesting 实施完成（待验收）

### 契约与迁移

- `packages/contracts/src/backtest.ts`：新增 Zod 契约与类型（BacktestConfig、BacktestTrade、EquityPoint、BacktestMetrics、DataCoverageReport、BacktestReport、RollingValidationResult、BaselineComparison 等），明确不含 Alpha/Beta 字段。
- `apps/worker/migrations/0007_backtesting.sql`：新增 `backtest_run`、`backtest_trade`、`equity_curve`、`backtest_report` 四表及索引。

### 纯函数引擎（`apps/worker/src/backtest/`）

- `coverage.ts`：周期解析、时间升序整理与覆盖分析（缺口/样本不足/时间范围）。
- `backtest-engine.ts`：`runBacktest(config, candles, options)` 逐根循环，严格 shift(1)（第 i 根信号仅在第 i+1 根 open 成交）、startupCandleCount 裁剪、同一时刻不重复持仓、现金与仓位守恒、确定性 runId。
- `signals.ts`：复用 v0.5.0 `adaptFeatures` + `computeRingScore` + `defaultStrategy` 重建历史信号，口径与影子运行一致。
- `execution.ts`：复用 v0.6.0 `matchCexOrderBook` / `matchAmm` / `checkRiskLimits`，纳入手续费、滑点、流动性上限与失败成交（FAILED 不记账）。
- `metrics.ts`：收益率、胜率、Profit Factor、最大回撤、持仓时间、交易次数、Sharpe/Sortino/Calmar（按每根 K 线收益率年化，口径在报告披露）与 1/N 等权买入持有基线。未定义值返回 null，不以有限大数伪造。
- `validation.ts`：in-sample/out-of-sample（默认 70%/30%）与 walk-forward 滚动窗口，段间不传递挂起信号。
- `report.ts`：完整报告 JSON + 指标口径说明 + 限制披露（无真实成交、滑点为模型假设、无 Alpha/Beta、无幸存者偏差消除保证等）。

### 服务、仓储与端点

- `repositories/backtest.ts`：D1 历史 K 线读取与 run/trade/equity/report 落库读取；重导出覆盖分析纯函数。
- `services/backtest-service.ts`：编排「加载历史→覆盖检查→运行回测→落库」，可接入历史风险快照。
- `endpoints/backtest.ts`：`BacktestRunsEndpoint`（`GET /api/v1/backtests`）与 `BacktestReportEndpoint`（`GET /api/v1/backtests/:runId`），沿用统一信封与 Zod 响应契约；待主线程注册进 `src/index.ts`。

### 测试与文档

- 单测与真实 D1 集成测试覆盖 shift(1) 防泄漏、startup 裁剪、现金/仓位守恒、成交失败、指标边界、时间切分无泄漏、报告披露与可重复性。
- 五件套文档齐备；`ACCEPTANCE.md` 状态为「待项目所有者确认」，未自行打 Tag。

决策依据：`ADR-0007`（已接受）。本阶段未改变冻结路线图范围。
