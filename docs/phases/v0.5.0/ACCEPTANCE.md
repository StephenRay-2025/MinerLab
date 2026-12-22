# v0.5.0 验收清单

- 阶段：v0.5.0 Scoring & Signals
- 状态：已验收（项目所有者确认）
- 依据：`ROADMAP.md` v0.5.0 完成定义、`ADR-0004`、`PLAN.md` 第 7 节
- 验收日期：2026-12-22

## 验收项

### 策略与评分

- [x] 三阶段策略接口（populate_indicators / entry / exit）为纯函数，显式 strategy_version。
- [x] 相同输入与策略版本产生相同 Ring Score 与 Confidence；每个评分分量有解释。
- [x] Confidence 定义为证据一致性，明确声明不是上涨概率。
- [x] 市场专用特征适配层覆盖 CEX 与 Solana；Solana 无价差用中立值不臆造。

### 信号与影子运行

- [x] 买卖信号生成、去重（dedupe_key 唯一）、confirm 闸门、拒绝原因均有记录。
- [x] 信号可追溯行情快照与评分（getSignalTrace）。
- [x] REJECT 标的不产生任何买卖信号（风险硬闸门）。
- [x] 影子运行记录 signal_outcome（产生时点价格），不产生任何交易。

### 工程与文档

- [x] typecheck / format / dry-run / Vitest（77 项）全绿。
- [x] `0005_signals.sql` 迁移可执行且本地 D1 表齐全。
- [x] 无 FreqAI/Optuna 自动调参、无付费 AI 依赖。
- [x] CHANGELOG、TEST_REPORT、KNOWN_ISSUES 已填写。
- [x] 项目所有者确认本阶段验收结论（2026-12-22）。
- [x] 创建 Git Tag `v0.5.0`（验收通过后）。

## 结论

实现层已满足 ROADMAP v0.5.0 完成定义与 ADR-0004 决策。项目所有者已于 2026-12-22 确认验收，并创建 Git Tag `v0.5.0`。已知问题以验收清单形式随版本接受，均不阻塞本阶段完成。
