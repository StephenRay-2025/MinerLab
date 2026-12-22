# MemeLab v0.4.0 — Risk Engine 阶段计划

- 阶段：v0.4.0 Risk Engine
- 状态：已实施（待验收）
- 基线：`ROADMAP.md`（冻结版）、`ADR-0003`（已接受）
- 上游依赖：v0.2.0 Market Data、v0.3.0 Discovery（候选实体与行情）
- 交易安全边界：仅输出风险结论；缺失数据不推断安全，不产生交易

## 1. 阶段目标

对 Solana 与 CEX 候选币建立可解释、可追溯、版本化的风险分析，统一输出 PASS/WARNING/REJECT/UNKNOWN，硬性拒绝优先，缺失数据保守化。

## 2. 范围

### 必须交付（P0）

1.  Solana 风险项：Mint/Freeze Authority、Supply、Largest Accounts/持仓集中度、流动性、可验证 LP 信息。
2.  CEX 风险项：上市状态、价差、订单簿深度、成交量、波动、交易状态。
3.  数据驱动规则：`rules`（code/severity/points/threshold/source/version/enabled）与 `rule_sets`（version/effective_at）。
4.  纯函数评分引擎；`risk_evaluation`（含 rule_version、verdict）与 `risk_evidence`（observed/source/explanation）。
5.  硬性拒绝（如 authority 活跃）一票否决，覆盖综合分。
6.  缺失数据/未检测项统一 WARNING/UNKNOWN，记 `not_checked`，禁止推断 PASS。
7.  规则版本切换与单测/集成测试。

### 可选交付（P1）

- 规则集 KV 缓存与灰度切换最小 API。
- 风险结论的最小 API（供 v0.7.0 Dashboard 预研）。

### 明确不做（Out of Scope）

- 评分/信号（v0.5.0）；交易；付费权威数据源；链上签名。

## 3. 架构决策（依据 ADR-0003）

- 规则数据化 + 版本集，修复调研发现的「硬编码、版本靠 git」缺口。
- 纯函数评分便于单测、可复现；证据结构逐条可溯源。
- 缺失数据强制保守化，直接满足冻结路线图完成定义。

## 4. 数据模型增量

- `rule`、`rule_set`、`risk_evaluation`、`risk_evidence`、`not_checked` 记录。
- 沿用上游 token/pool、行情与 D1 基础表。

## 5. 任务拆分与顺序

---

序 ID 任务 依赖 完成证据

---

1 R001 风险规则表与规则集模型 无 D1 迁移 + 单测
2 R002 Solana 风险项采集 v0.3.0 D003 解析单测 + 证据样本
3 R003 CEX 风险项采集 v0.2.0 M004 解析单测 + 证据样本
4 R004 纯函数评分引擎 R001 评分单测（可复现）
5 R005 硬性拒绝与缺失数据保守化 R004 一票否决/UNKNOWN 测试
6 R006 证据落库与可追溯 R001–R005 evidence 关联测试
7 R007 规则版本切换与文档验收 全部 版本切换测试 + ACCEPTANCE

---

## 6. 测试计划

- 单元：规则匹配、评分公式、硬性拒绝优先级、缺失数据语义、证据序列化。
- 集成：规则版本切换、证据追溯、缺失/异常不被标记 PASS。
- 构建：`format:check`、typecheck、dry-run、Vitest 全绿。

## 7. 验收清单

- [ ] 规则有版本；风险结果可解释、可追溯。
- [ ] 数据缺失与检测异常不会被标记为 PASS；not_checked 如实披露。
- [ ] 硬性拒绝优先于综合分；无付费权威数据源。
- [ ] 文档五件套与 Git Tag `v0.4.0`（验收通过后）完成。

## 8. 成本与安全约束

零新增付费成本；权威数据源转付费时暂停对应规则并上报；数据缺失一律保守化。
