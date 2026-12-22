# ADR-0004: 评分与信号采用三阶段策略接口 + 影子运行，Ring Score 语义化

- **状态**：已接受（Accepted）
- **日期**：2026-12-21
- **影响版本**：v0.5.0 Scoring & Signals
- **决策者**：项目所有者（2026-12-22 确认接受）
- **相关 ADR**：ADR-0003（依赖风险结果）、ADR-0001（统一行情模型）

## 1. 上下文（Context）

v0.5.0 需建立市场专用特征适配层、Ring Score、Confidence、权重配置与策略版本，生成买卖信号并去重、记录拒绝原因与历史，先影子运行。冻结路线图要求：相同输入与策略版本产生相同结果；每个评分有解释；Confidence 不被描述为上涨概率；信号可追溯行情快照。

## 2. 决策（Decision）

我们将借鉴 Freqtrade 的三阶段策略接口，定义**纯函数策略契约**：`populate_indicators`（特征）→ `populate_entry_trend` / `populate_exit_trend`（信号列），并有显式 `strategy_version`。具体决策：

- Ring Score 为可配置权重的加权评分，每个评分附带解释写入 `score_evaluation`。
- Confidence 明确定义为「证据一致性/置信程度」，**禁止**表述为上涨概率。
- 信号写入 `signal` 表并去重，拒绝原因写 `reject_reason`，信号关联行情快照 ID。
- v0.5.0 **先影子运行**：信号写入 `signal_outcome` 记录产生时点与后续表现，不产生任何交易。

## 3. 变更原因（Rationale）

- 调研（`freqtrade/freqtrade`）确认三阶段接口与信号列契约成熟，且 `INTERFACE_VERSION` 的版本化做法值得借鉴。
- 调研特别指出 Freqtrade 的「评分」实为 hyperopt 参数而非信号打分，因此 Ring Score/Confidence 需 MemeLab 自定义语义，避免误用。
- 纯函数 + 版本化保证「相同输入与策略版本结果一致」这一完成定义。

## 4. 后果（Consequences）

### 正面

- 策略可复现、可版本化，评分与信号可解释、可追溯。
- 影子运行在不引入真实交易风险的前提下积累策略表现数据，为 v0.8.0 回测提供素材。

### 负面 / 代价

- 不采用 FreqAI/Optuna 等自动调参，权重需人工配置与验证。
- 特征适配层需同时覆盖 CEX 与 Solana 两类市场，建模成本较高。

## 5. 成本影响（Cost Impact）

- **不引入新增付费成本**。不接付费 AI/调参 API；策略计算在 Workers CPU 时限内以纯函数完成。
- 若单次计算超出 CPU 时限，拆批处理并 `waitUntil`，不升级付费套餐。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.5.0 范围或发布门槛，**否**。
- 与 ADR-0003：风险结果作为硬约束输入，REJECT 标的不产生买入信号。
- 与 v0.1.0 骨架：沿用 D1 迁移、统一响应信封与测试范式。

## 7. 回滚方案（Rollback）

- 触发条件：策略版本导致信号质量下降，或 Confidence 语义被误用为概率。
- 回退步骤：通过 `strategy_version` 切换回上一版本；影子运行可直接关闭信号产出而不影响交易（本版本无交易路径）。
- 数据兼容：信号与评分记录含版本字段，旧结果可保留对照。

## 8. 备选方案（Alternatives Considered）

- **引入 FreqAI 自动调参**：否决——依赖 Python 生态与付费/重计算资源，违反零新增成本与 Workers 约束。
- **无版本的即时评分**：否决——无法满足「相同输入与策略版本结果一致」的可复现要求。

## 9. 验收关联

v0.5.0 `TEST_REPORT.md` / `ACCEPTANCE.md`：相同输入与策略版本结果一致；每个评分有解释；Confidence 语义正确；信号可追溯行情快照；影子运行不产生交易。
