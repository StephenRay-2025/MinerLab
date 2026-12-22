import { z } from "zod";

/**
 * 评分与信号契约（v0.5.0 / ADR-0004）。
 * 三阶段策略接口：populate_indicators -> populate_entry/exit_trend。
 * Ring Score 为可解释加权评分；Confidence 定义为证据一致性（禁止表述为上涨概率）。
 * 全部为影子运行，不产生交易。
 */

export const signalActionSchema = z.enum(["BUY", "SELL"]);
export type SignalAction = z.infer<typeof signalActionSchema>;

export const signalDirectionSchema = z.enum(["long", "short"]);
export type SignalDirection = z.infer<typeof signalDirectionSchema>;

/** 指标值：规整后的数值特征，附来源与观测时间由 snapshot 统一承载。 */
export const indicatorValueSchema = z.object({
  name: z.string(),
  value: z.number(),
  explain: z.string(),
});
export type IndicatorValue = z.infer<typeof indicatorValueSchema>;

/** 特征快照：策略输入的不可变快照，信号可追溯至此。 */
export const featureSnapshotSchema = z.object({
  snapshotId: z.string(),
  tokenId: z.string(),
  scope: z.enum(["cex", "solana"]),
  timestamp: z.number().int(),
  indicators: z.array(indicatorValueSchema),
  riskVerdict: z.enum(["PASS", "WARNING", "REJECT", "UNKNOWN"]),
  sourceRefs: z.array(z.string()),
});
export type FeatureSnapshot = z.infer<typeof featureSnapshotSchema>;

/** 评分分量：单个特征的贡献与解释。 */
export const scoreComponentSchema = z.object({
  indicator: z.string(),
  weight: z.number(),
  normalized: z.number(),
  contribution: z.number(),
  explain: z.string(),
});
export type ScoreComponent = z.infer<typeof scoreComponentSchema>;

/**
 * Ring Score 结果。
 * ringScore: 加权分（0-100）；confidence: 证据一致性（0-1），**不代表上涨概率**。
 * confidence 由证据同意度、数据完整度、风险确定性共同决定，仅表示"信号证据是否一致可信"。
 */
export const scoreResultSchema = z.object({
  ringScore: z.number(),
  confidence: z.number().min(0).max(1),
  components: z.array(scoreComponentSchema),
  confidenceBasis: z.string(),
  strategyVersion: z.string(),
});
export type ScoreResult = z.infer<typeof scoreResultSchema>;

/** 策略权重配置：按版本存储，可复现。 */
export const strategyWeightsSchema = z.object({
  strategyVersion: z.string(),
  weights: z.record(z.number()),
  entryThreshold: z.number(),
  exitThreshold: z.number(),
  ringScoreMin: z.number(),
  confidenceMin: z.number().min(0).max(1),
});
export type StrategyWeights = z.infer<typeof strategyWeightsSchema>;

/** 信号：关联快照与评分，含 tag 与去重键。 */
export const signalSchema = z.object({
  signalId: z.string(),
  tokenId: z.string(),
  scope: z.enum(["cex", "solana"]),
  action: signalActionSchema,
  direction: signalDirectionSchema,
  tag: z.string(),
  dedupeKey: z.string(),
  ringScore: z.number(),
  confidence: z.number(),
  snapshotId: z.string(),
  strategyVersion: z.string(),
  createdAt: z.number().int(),
});
export type Signal = z.infer<typeof signalSchema>;

/** 拒绝原因：信号被 confirm/禁买规则拒绝时记录，便于审计。 */
export const rejectReasonSchema = z.object({
  tokenId: z.string(),
  reason: z.string(),
  stage: z.enum(["risk_gate", "threshold", "confirm", "dedupe"]),
  strategyVersion: z.string(),
  observedAt: z.number().int(),
});
export type RejectReason = z.infer<typeof rejectReasonSchema>;

/** 影子运行表现：信号产生时点与后续价格快照，仅记录不交易。 */
export const signalOutcomeSchema = z.object({
  signalId: z.string(),
  observedAt: z.number().int(),
  priceAtSignal: z.number().nullable(),
  priceAfter: z.number().nullable(),
  note: z.string(),
});
export type SignalOutcome = z.infer<typeof signalOutcomeSchema>;

/** 三阶段策略的纯函数契约（类型层面约束，实现见 worker/src/strategy）。 */
export interface StrategyContract {
  readonly strategyVersion: string;
  populateIndicators(snapshot: FeatureSnapshot): IndicatorValue[];
  populateEntryTrend(snapshot: FeatureSnapshot, score: ScoreResult): Signal | null;
  populateExitTrend(snapshot: FeatureSnapshot, score: ScoreResult): Signal | null;
}

/** 默认权重配置 v0.5.0。 */
export const DEFAULT_STRATEGY_VERSION = "v0.5.0";

export const DEFAULT_WEIGHTS: StrategyWeights = {
  strategyVersion: DEFAULT_STRATEGY_VERSION,
  weights: {
    price_momentum: 0.3,
    volume_trend: 0.2,
    spread_quality: 0.2,
    risk_safety: 0.3,
  },
  entryThreshold: 60,
  exitThreshold: 40,
  ringScoreMin: 0,
  confidenceMin: 0.5,
};
