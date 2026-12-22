# MemeLab v0.5.0 — Scoring & Signals 阶段计划

- 阶段：v0.5.0 Scoring & Signals
- 状态：已实施（待验收）
- 基线：`ROADMAP.md`（冻结版）、`ADR-0004`（已接受）
- 上游依赖：v0.2.0 行情、v0.3.0 候选、v0.4.0 风险（REJECT 硬约束）
- 交易安全边界：仅影子运行记录信号，不产生任何交易

## 1. 阶段目标

建立市场专用特征适配层与版本化评分策略，生成可解释、可追溯、可复现的买卖信号并先影子运行，为回测与模拟交易提供信号源。

## 2. 范围

### 必须交付（P0）

1.  市场专用特征适配层（CEX 与 Solana 两类）。
2.  三阶段策略接口（纯函数）：`populate_indicators` → `populate_entry_trend` / `populate_exit_trend`，显式 `strategy_version`。
3.  Ring Score 加权评分 + Confidence（证据一致性，禁止表述为上涨概率）+ 权重配置。
4.  买卖信号生成、去重、confirm 闸门、拒绝原因、历史记录，关联行情快照。
5.  影子运行：`signal_outcome` 记录信号产生时点与后续表现，不产生交易。
6.  可复现测试（相同输入 + 版本结果一致）。

### 可选交付（P1）

- 信号最小 API（供 v0.7.0 Dashboard 预研）。
- 权重配置的最小管理界面（受权限保护）。

### 明确不做（Out of Scope）

- FreqAI/Optuna 自动调参、付费 AI；交易执行；杠杆。

## 3. 架构决策（依据 ADR-0004）

- 借鉴 Freqtrade 三阶段接口与信号列契约；Ring Score/Confidence 自定义语义，不误用。
- 纯函数 + 版本化保证可复现；先影子运行积累表现数据。

## 4. 数据模型增量

- `strategy_version`、`feature_snapshot`、`score_evaluation`、`signal`、`signal_outcome`、`reject_reason`。
- 沿用上游风险结果（REJECT 标的禁买）、行情快照。

## 5. 任务拆分与顺序

---

序 ID 任务 依赖 完成证据

---

1 S001 三阶段策略接口与版本契约 无 contracts 类型 + 接口单测
2 S002 市场特征适配层（CEX/Solana） S001、v0.2.0 特征单测
3 S003 Ring Score 与 Confidence S001 评分单测（可复现）
4 S004 信号生成/去重/confirm/拒绝原因 S002、S003、v0.4.0 信号单测
5 S005 证据解释与快照关联 S003、S004 可追溯测试
6 S006 影子运行与表现记录 S004 signal_outcome 记录
7 S007 集成测试与文档验收 全部 集成测试 + ACCEPTANCE

---

## 6. 测试计划

- 单元：策略纯函数、评分解释、confidence 语义、信号去重、拒绝原因。
- 集成：相同输入+版本结果一致；信号可追溯快照；影子运行无交易副作用。
- 构建：`format:check`、typecheck、dry-run、Vitest 全绿。

## 7. 验收清单

- [ ] 相同输入与策略版本结果一致；每个评分有解释。
- [ ] Confidence 语义正确（非上涨概率）；信号可追溯行情快照。
- [ ] 影子运行不产生交易；REJECT 标的不产生买入信号。
- [ ] 无付费 AI/调参依赖。
- [ ] 文档五件套与 Git Tag `v0.5.0`（验收通过后）完成。

## 8. 成本与安全约束

零新增付费成本；策略计算在 Workers CPU 时限内，超限拆批 `waitUntil`，不升级套餐；无真实交易路径。
