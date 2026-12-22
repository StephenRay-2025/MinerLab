import { z } from "zod";

/**
 * 风险引擎契约（v0.4.0 / ADR-0003）。
 * 统一输出 PASS/WARNING/REJECT/UNKNOWN；硬性拒绝优先；缺失数据不推断为 PASS；结果可追溯到证据与规则版本。
 */

export const riskVerdictSchema = z.enum(["PASS", "WARNING", "REJECT", "UNKNOWN"]);
export type RiskVerdict = z.infer<typeof riskVerdictSchema>;

export const riskSeveritySchema = z.enum(["INFO", "WARNING", "CRITICAL"]);
export type RiskSeverity = z.infer<typeof riskSeveritySchema>;

export const evidenceStateSchema = z.enum(["OBSERVED", "MISSING", "NOT_CHECKED"]);
export type EvidenceState = z.infer<typeof evidenceStateSchema>;

/** 规则类型：决定观察到事实后如何判定。 */
export const ruleKindSchema = z.enum([
  "authority_active", // 观察到 true 即硬性拒绝
  "threshold_below", // observed < threshold 触发
  "threshold_above", // observed > threshold 触发
  "status_is", // observed === expected 触发
  "presence", // 存在性检查，缺失保守化
]);
export type RuleKind = z.infer<typeof ruleKindSchema>;

export const ruleSchema = z.object({
  code: z.string(),
  scope: z.enum(["solana", "cex"]),
  kind: ruleKindSchema,
  severity: riskSeveritySchema,
  points: z.number().int().min(0),
  threshold: z.number().nullable(),
  expected: z.string().nullable(),
  source: z.string(),
  version: z.string(),
  enabled: z.boolean(),
  hardReject: z.boolean(),
  description: z.string(),
});
export type Rule = z.infer<typeof ruleSchema>;

export const ruleSetSchema = z.object({
  version: z.string(),
  effectiveAt: z.number().int(),
  ruleCodes: z.array(z.string()),
});
export type RuleSet = z.infer<typeof ruleSetSchema>;

/** 单条证据：observed 原始观测值（已规整）、source 来源、state 与说明。 */
export const riskEvidenceSchema = z.object({
  code: z.string(),
  state: evidenceStateSchema,
  observed: z.union([z.string(), z.number(), z.boolean(), z.null()]),
  source: z.string(),
  explanation: z.string(),
});
export type RiskEvidence = z.infer<typeof riskEvidenceSchema>;

/** 风险输入：每种风险项一个观测值；缺失项不提供，由引擎保守化。 */
export const riskInputSchema = z.object({
  tokenId: z.string(),
  scope: z.enum(["solana", "cex"]),
  observations: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])),
  observedAt: z.number().int(),
});
export type RiskInput = z.infer<typeof riskInputSchema>;

/** 风险结论：verdict + 分数 + 逐条证据 + 规则版本 + 未检测项。 */
export const riskEvaluationSchema = z.object({
  tokenId: z.string(),
  scope: z.enum(["solana", "cex"]),
  verdict: riskVerdictSchema,
  score: z.number().int(),
  ruleVersion: z.string(),
  evidence: z.array(riskEvidenceSchema),
  notChecked: z.array(z.string()),
  evaluatedAt: z.number().int(),
});
export type RiskEvaluation = z.infer<typeof riskEvaluationSchema>;

/** 未检测项：如 LP 锁，如实记 not_checked，不推断为安全。 */
export const NOT_CHECKED_ITEMS = ["lp_lock_status"] as const;

/** 判定严重程度顺序：REJECT > WARNING > PASS。UNKNOWN 单独处理（不参与比较，直接保守化）。 */
export const VERDICT_RANK: Record<Exclude<RiskVerdict, "UNKNOWN">, number> = {
  PASS: 0,
  WARNING: 1,
  REJECT: 2,
};

export function worseVerdict(a: RiskVerdict, b: RiskVerdict): RiskVerdict {
  if (a === "UNKNOWN" || b === "UNKNOWN") return "UNKNOWN";
  return VERDICT_RANK[a] >= VERDICT_RANK[b] ? a : b;
}
