import { z } from "zod";
import { assetClassSchema, sourceIdSchema } from "./market";

/**
 * 多策略注册表与跨资产标准化回测契约（ADR-0012 / AlphaEngine G2）。
 * 策略决策为纯函数：仅读取信号时点及之前的 K 线，回测引擎按 shift(1) 在下一根 open 成交。
 * 无真实下单、无 API Key、无收益承诺；所有绩效指标附样本覆盖与模型假设披露。
 */

export const strategyIdSchema = z.enum(["ring_score", "momentum_breakout", "mean_reversion"]);
export type StrategyId = z.infer<typeof strategyIdSchema>;

export const strategyDescriptorSchema = z.object({
  id: strategyIdSchema,
  version: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string().min(1),
  assetClasses: z.array(assetClassSchema).min(1),
  parameters: z.record(z.union([z.number(), z.string(), z.boolean()])),
  requiredIndicators: z.array(z.string()),
  riskVerdictRequired: z.boolean(),
  deterministic: z.literal(true),
  explanationFields: z.array(z.string()),
});
export type StrategyDescriptor = z.infer<typeof strategyDescriptorSchema>;

export const explanationFactorSchema = z.object({
  name: z.string(),
  value: z.number(),
  weight: z.number(),
  direction: z.enum(["bullish", "bearish", "neutral"]),
});
export type ExplanationFactor = z.infer<typeof explanationFactorSchema>;

export const strategyDecisionSchema = z.object({
  action: z.enum(["BUY", "SELL"]).nullable(),
  confidence: z.number().min(0).max(1),
  explanation: z.object({
    summary: z.string(),
    factors: z.array(explanationFactorSchema),
  }),
  strategyId: strategyIdSchema,
  version: z.string(),
  symbol: z.string(),
  assetClass: assetClassSchema,
  ts: z.number().int(),
});
export type StrategyDecision = z.infer<typeof strategyDecisionSchema>;

/** 资产类别成本与合约模型（显式假设，回测报告须披露）。 */
export const crossAssetCostModelSchema = z.object({
  assetClass: assetClassSchema,
  makerFee: z.number().min(0),
  takerFee: z.number().min(0),
  slippage: z.number().min(0),
  contractMultiplier: z.number().positive(),
  marginRate: z.number().min(0).max(1),
  liquidationBufferPct: z.number().min(0),
  tickSize: z.number().positive(),
  assumptions: z.array(z.string()),
});
export type CrossAssetCostModel = z.infer<typeof crossAssetCostModelSchema>;

export const crossAssetBacktestConfigSchema = z.object({
  symbol: z.string().min(1),
  assetClass: assetClassSchema,
  source: sourceIdSchema,
  interval: z.string().min(1),
  startTs: z.number().int(),
  endTs: z.number().int(),
  initialCash: z.number().positive(),
  startupCandleCount: z.number().int().min(0),
  strategyId: strategyIdSchema,
  /** 覆盖注册表默认参数；仅允许数值。 */
  parameters: z.record(z.number()).default({}),
  /** 是否执行 70/30 时间切分 + 3 段滚动验证。 */
  validateRolling: z.boolean().default(true),
});
export type CrossAssetBacktestConfig = z.infer<typeof crossAssetBacktestConfigSchema>;

export const crossAssetBacktestResultSchema = z.object({
  config: crossAssetBacktestConfigSchema,
  strategyVersion: z.string(),
  registrySignature: z.string(),
  engineVersion: z.string(),
  reportHash: z.string(),
  candleCount: z.number().int().min(0),
  /** 固定口径指标（与 v0.8.0 backtestMetricsSchema 一致）。 */
  metrics: z.object({
    totalReturnPct: z.number(),
    winRate: z.number().min(0).max(1),
    profitFactor: z.number().nullable(),
    maxDrawdownPct: z.number().min(0),
    avgHoldingMs: z.number(),
    tradeCount: z.number().int().min(0),
    finalEquity: z.number(),
    sharpe: z.number().nullable(),
    sortino: z.number().nullable(),
    calmar: z.number().nullable(),
    baselineReturnPct: z.number(),
    excessReturnPct: z.number(),
  }),
  coverage: z.object({
    startTs: z.number().int().nullable(),
    endTs: z.number().int().nullable(),
    gaps: z.number().int().min(0),
    limitations: z.array(z.string()),
  }),
  validation: z
    .object({
      inSampleReturnPct: z.number(),
      outOfSampleReturnPct: z.number(),
      noLeakage: z.boolean(),
      notes: z.array(z.string()),
    })
    .nullable(),
  limitations: z.array(z.string()),
});
export type CrossAssetBacktestResult = z.infer<typeof crossAssetBacktestResultSchema>;

export const crossAssetSuiteReportSchema = z.object({
  generatedAt: z.number().int(),
  engineVersion: z.string(),
  registrySignature: z.string(),
  runs: z.array(crossAssetBacktestResultSchema),
  reproducibility: z.object({
    deterministic: z.literal(true),
    allHashesMatch: z.boolean(),
    mismatchedRunIds: z.array(z.string()),
  }),
  limitations: z.array(z.string()),
});
export type CrossAssetSuiteReport = z.infer<typeof crossAssetSuiteReportSchema>;
