# v0.4.0 变更记录

## 2026-12-22 — Risk Engine 实施完成

- `packages/contracts/src/risk.ts`：新增风险契约（verdict PASS/WARNING/REJECT/UNKNOWN、severity、evidenceState、ruleKind、Rule/RuleSet/RiskEvidence/RiskInput/RiskEvaluation、NOT_CHECKED_ITEMS、worseVerdict）。
- `migrations/0004_risk_engine.sql`：rule_set/rule/risk_evaluation/risk_evidence/not_checked 五表与索引。
- `repositories/risk.ts`：规则集加载（按 effective_at 选生效版本）、saveRuleSet（版本隔离覆盖）、saveEvaluation（评估+证据批量落库）、getEvaluationTrace、recordNotChecked。
- `risk/default-rules.ts`：默认规则集 v0.4.0（Mint/Freeze Authority 硬拒绝、Top10 集中度、低流动性、LP 锁 not_checked、CEX 交易状态硬拒绝、价差）。
- `risk/solana-collector.ts` / `risk/cex-collector.ts`：Solana（Mint/Freeze Authority、Supply、Top10 集中度、流动性）与 CEX（交易状态、价差、成交量、波动、深度）风险项采集，解析与 fetch 分离，缺失项不写入。
- `risk/scoring.ts`：纯函数评分引擎——硬性拒绝/CRITICAL 一票否决、缺失数据不推断 PASS（MISSING→WARNING/UNKNOWN）、NOT_CHECKED→UNKNOWN 且不推断安全、逐条证据、可复现。
- `services/risk-service.ts`：规则集幂等加载、采集→评分→落库编排、批量评估失败隔离、verdict 汇总。
- `scheduler/risk-cron.ts` + `index.ts`：新增 `*/30 * * * *` 风险 Cron，批次上限 5（控制 RPC 成本），写 job_runs。
- 测试：新增 risk-scoring 单测（10 项）与 risk-service 真实 D1 集成测试（4 项：规则版本切换、证据追溯/not_checked、缺失不 PASS、硬拒绝持久化）；合计 11 文件 61 用例通过。

决策依据：`ADR-0003`（已接受）。本阶段未改变冻结路线图范围。
