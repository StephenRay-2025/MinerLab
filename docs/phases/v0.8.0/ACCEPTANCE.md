# v0.8.0 验收清单

- 阶段：v0.8.0 Backtesting
- 状态：已验收（项目所有者确认）
- 依据：`ROADMAP.md` v0.8.0 完成定义、`ADR-0007`、`PLAN.md` 第 7 节
- 验收日期：2026-12-22

## 验收项（已实施，待确认）

### 防泄漏与口径

- [x] 逐根循环 + `shift(1)`：第 i 根产生的信号仅在 i+1 根开盘价成交；单测以「未来价格暴涨」证明无同根成交。
- [x] `startupCandleCount` 裁剪生效；同一时刻不重复持仓；现金与仓位守恒。
- [x] 时间切分（默认 70%/30%）与 walk-forward 滚动窗口，训练段指标不使用测试段数据。

### 复用与模拟

- [x] 信号重建复用 v0.5.0 `adaptFeatures` / `computeRingScore` / `defaultStrategy`，与影子运行口径一致。
- [x] 成交模拟复用 v0.6.0 `matchCexOrderBook` / `matchAmm` / `checkRiskLimits`，纳入手续费、滑点、流动性上限与失败成交（FAILED 不记账）。

### 指标、基线与报告

- [x] 指标口径有定义并在报告披露：收益率、胜率、Profit Factor、最大回撤、持仓时间、交易次数、资金曲线、Sharpe/Sortino/Calmar（按每根 K 线收益率年化）。
- [x] 1/N 等权买入持有基线可复现；未杜撰 Alpha/Beta（契约与报告均无对应字段）。
- [x] 报告含数据覆盖、样本数、策略/引擎版本、指标口径与限制披露（无真实成交、滑点模型假设、无幸存者偏差消除保证）。

### 可重复性与落库

- [x] `backtest_run` / `backtest_trade` / `equity_curve` / `backtest_report` 四表落库；真实 D1 集成测试验证落库与读取一致。
- [x] 同输入两次运行结果完全一致。

### 工程与文档

- [x] `CHANGELOG.md`、`TEST_REPORT.md`、`KNOWN_ISSUES.md` 已填写；`PLAN.md` 状态为「已实施（待验收）」。
- [x] 主线程完成端点注册（`src/index.ts`：`GET /api/v1/backtests`、`GET /api/v1/backtests/:runId`）与全仓回归/构建自检（全仓 133 worker + 5 dashboard 用例通过，dry-run / schema / 16 路径 / 8 段本地 D1 迁移全绿，curl 冒烟 200）。
- [x] 项目所有者确认本阶段验收结论。
- [x] 创建 Git Tag `v0.8.0`（验收通过后）。

## 结论

已按 ADR-0007 完成 B001–B008 并通过全仓回归与启动冒烟，阶段验收通过。遗留项见 `KNOWN_ISSUES.md`（未做联网历史回填与长回测拆批压测，均不阻塞验收）。
