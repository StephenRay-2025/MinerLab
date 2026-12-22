# ADR-0003: 风险引擎采用数据驱动规则表 + 证据可追溯，缺失数据不推断安全

- **状态**：已接受（Accepted）
- **日期**：2026-12-21
- **影响版本**：v0.4.0 Risk Engine
- **决策者**：项目所有者（2026-12-22 确认接受）
- **相关 ADR**：ADR-0002（依赖其代币与池数据）、ADR-0001（统一行情模型）

## 1. 上下文（Context）

v0.4.0 需对 Solana 与 CEX 做风险分析，统一输出 PASS/WARNING/REJECT/UNKNOWN，且规则有版本、结果可解释可追溯、数据缺失与检测异常不得标记 PASS。调研发现 Scout 类实现把规则硬编码在 `scoring.py`、版本仅靠 git，这是可改进的缺口；RugCheck 明确不检测 LP 锁并记 `not_checked`，且对缺失数据一律升级为 WARNING。

## 2. 决策（Decision）

我们将采用**数据驱动规则 + 版本化规则集 + 结构化证据**：

- D1 建 `rules`（code/severity/points/threshold/source/version/enabled）与 `rule_sets`（version/effective_at），评分由纯函数执行，不依赖 I/O。
- 评估写入 `risk_evaluation`（含 rule_version、verdict）与 `risk_evidence`（observed、source、explanation），逐条可溯源。
- **硬性拒绝优先**：Mint/Freeze Authority 活跃等高精度规则直接置 REJECT，覆盖综合分。
- **缺失数据语义**：统一升级为 WARNING 或 UNKNOWN，并计入不确定惩罚，禁止推断为 PASS；未检测项（如 LP 锁）如实记 `not_checked`。

## 3. 变更原因（Rationale）

- 规则数据化修复了调研发现的「规则硬编码、版本靠 git」缺口，使规则可版本化、可灰度、可审计。
- 纯函数评分便于单测模拟，符合专家工程规范中「服务层不依赖 I/O」的要求。
- 缺失数据强制保守化，直接满足冻结路线图「数据缺失不能推断为安全」的完成定义。

## 4. 后果（Consequences）

### 正面

- 规则可独立发布与回滚，结果可解释可追溯。
- 缺失数据与安全判定解耦，降低误判为 PASS 的风险。

### 负面 / 代价

- 规则表与证据表增加数据建模与迁移工作量。
- 纯函数需要把外部数据先整理成规整输入，增加一层适配。

## 5. 成本影响（Cost Impact）

- **不引入新增付费成本**。规则与证据存于 D1，规则集可缓存于 KV（免费额度内）。
- 若权威数据源转为付费，先暂停对应规则并上报，不自动接入付费 API。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.4.0 范围或发布门槛，**否**。
- 与 ADR-0001/0002：复用统一行情模型与发现数据。
- 与 v0.1.0 骨架：复用 D1 迁移、统一响应信封；风险结果纳入 `/system/status` 之外的业务接口，沿用 request ID 与错误映射。

## 7. 回滚方案（Rollback）

- 触发条件：规则版本导致大面积误判，或证据结构不满足追溯需求。
- 回退步骤：通过 `rule_sets.effective_at` 切换到上一版本规则集；评估记录保留，可重算。
- 数据兼容：`risk_evaluation` 记录 rule_version，旧结果不会被误读为新规则结论。

## 8. 备选方案（Alternatives Considered）

- **硬编码规则（Scout 式）**：否决——版本靠 git、不可灰度、追溯困难。
- **单一综合分替代硬性拒绝**：否决——高危 authority 需一票否决，不能被其他正面信号抵消。

## 9. 验收关联

v0.4.0 `TEST_REPORT.md` / `ACCEPTANCE.md`：规则有版本；风险结果可解释可追溯；数据缺失与检测异常不会被标记为 PASS；not_checked 如实披露；硬性拒绝优先于综合分。
