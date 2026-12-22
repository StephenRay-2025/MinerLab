import { z } from "zod";
import { sourceIdSchema, type OHLCV } from "./market";

/**
 * 回测契约（v0.8.0 / ADR-0007）。
 * 纯历史模拟：无真实交易、无 API Key、无 Alpha/Beta 归因。
 * 所有时间戳为毫秒，收益类百分比字段以「百分点」表示（如 12.5 表示 12.5%），
 * winRate 为 0-1 比例，滑点/手续费率为小数（0.001 = 0.1%）。
 */

export const ENGINE_VERSION = "0.8.0" as const;

export const backtestScopeSchema = z.enum(["cex", "solana"]);
export type BacktestScope = z.infer<typeof backtestScopeSchema>;

export const backtestStatusSchema = z.enum(["RUNNING", "COMPLETED", "FAILED"]);
export type BacktestStatus = z.infer<typeof backtestStatusSchema>;

export const backtestFeesSchema = z.object({
  /** 挂单费率（小数），用于 RiskLimits.feeMaker。 */
  maker: z.number().min(0),
  /** 吃单费率（小数），用于 RiskLimits.feeTaker。 */
  taker: z.number().min(0),
  /** 固定费用（计价货币），用于 RiskLimits.feeFlat。 */
  flat: z.number().min(0),
});
export type BacktestFees = z.infer<typeof backtestFeesSchema>;

export const backtestConfigSchema = z.object({
  symbol: z.string().min(1),
  scope: backtestScopeSchema,
  source: sourceIdSchema,
  /** K 线周期，如 1m / 5m / 15m / 1h / 4h / 1d，或毫秒数字字符串。 */
  interval: z.string().min(1),
  startTs: z.number().int(),
  endTs: z.number().int(),
  initialCash: z.number().positive(),
  /** 启动期裁剪：前 N 根 K 线不产生信号，也不产生成交。 */
  startupCandleCount: z.number().int().min(0),
  fees: backtestFeesSchema,
  /** 模型滑点率（小数），沿交易方向偏离成交价。 */
  slippage: z.number().min(0),
  strategyVersion: z.string().min(1),
});
export type BacktestConfig = z.infer<typeof backtestConfigSchema>;

export const backtestTradeStatusSchema = z.enum(["FILLED", "PARTIALLY_FILLED", "FAILED"]);
export type BacktestTradeStatus = z.infer<typeof backtestTradeStatusSchema>;

export const backtestTradeSchema = z.object({
  tradeId: z.string(),
  runId: z.string(),
  symbol: z.string(),
  source: sourceIdSchema,
  side: z.enum(["BUY", "SELL"]),
  /** 产生信号的那根 K 线时间戳（signal[i]）。 */
  signalTs: z.number().int(),
  /** 实际成交的那根 K 线时间戳（signal[i] 在 i+1 成交）。 */
  ts: z.number().int(),
  price: z.number(),
  amount: z.number(),
  fee: z.number(),
  status: backtestTradeStatusSchema,
  realizedPnl: z.number(),
  /** 平仓持仓时长（毫秒）；买入或失败成交为 null。 */
  holdingMs: z.number().nullable(),
  cashAfter: z.number(),
  positionAfter: z.number(),
  avgPriceAfter: z.number(),
  reason: z.string().nullable(),
});
export type BacktestTrade = z.infer<typeof backtestTradeSchema>;

export const equityPointSchema = z.object({
  ts: z.number().int(),
  equity: z.number(),
  cash: z.number(),
  positionAmount: z.number(),
  price: z.number(),
  /** 相对历史峰值的回撤（百分点）。 */
  drawdownPct: z.number(),
});
export type EquityPoint = z.infer<typeof equityPointSchema>;

/**
 * 指标口径（详见报告 metricDefinitions）：
 * - profitFactor / sharpe / sortino / calmar 在无定义时为 null（不以有限大数伪造）。
 * - sharpe / sortino 按每根 K 线收益率计算并以 sqrt(periodsPerYear) 年化。
 * - calmar = 年化收益率(%) / 最大回撤(%)；最大回撤为 0 时为 null。
 * - 明确不包含 Alpha/Beta。
 */
export const backtestMetricsSchema = z.object({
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
});
export type BacktestMetrics = z.infer<typeof backtestMetricsSchema>;

export const coverageGapSchema = z.object({
  /** 缺口前一根 K 线时间戳。 */
  fromTs: z.number().int(),
  /** 缺口后一根 K 线时间戳。 */
  toTs: z.number().int(),
  /** 估算缺失的 K 线根数。 */
  missingCandles: z.number().int().min(0),
});
export type CoverageGap = z.infer<typeof coverageGapSchema>;

export const dataCoverageReportSchema = z.object({
  candleCount: z.number().int().min(0),
  startTs: z.number().int().nullable(),
  endTs: z.number().int().nullable(),
  expectedIntervalMs: z.number().int().positive(),
  gaps: z.array(coverageGapSchema),
  limitations: z.array(z.string()),
});
export type DataCoverageReport = z.infer<typeof dataCoverageReportSchema>;

export const baselineComparisonSchema = z.object({
  /** 1/N 等权买入持有：首根 open 买入、末根 close 估值，无费用。 */
  method: z.literal("1/N equal-weight buy & hold"),
  symbols: z.array(z.string()),
  returnPct: z.number(),
  excessReturnPct: z.number(),
});
export type BaselineComparison = z.infer<typeof baselineComparisonSchema>;

export const backtestReportSchema = z.object({
  runId: z.string(),
  generatedAt: z.number().int(),
  engineVersion: z.string(),
  strategyVersion: z.string(),
  config: backtestConfigSchema,
  coverage: dataCoverageReportSchema,
  sampleCount: z.number().int().min(0),
  metrics: backtestMetricsSchema,
  baseline: baselineComparisonSchema,
  /** 指标口径说明（含 Sharpe/Sortino/Calmar 年化口径）。 */
  metricDefinitions: z.record(z.string()),
  /** 限制披露：无真实成交、滑点模型假设、无 Alpha/Beta、无幸存者偏差消除保证等。 */
  limitations: z.array(z.string()),
});
export type BacktestReport = z.infer<typeof backtestReportSchema>;

export const backtestRunSummarySchema = z.object({
  run_id: z.string(),
  symbol: z.string(),
  source: sourceIdSchema,
  scope: backtestScopeSchema,
  interval: z.string(),
  start_ts: z.number().int(),
  end_ts: z.number().int(),
  strategy_version: z.string(),
  engine_version: z.string(),
  status: backtestStatusSchema,
  config_json: z.string(),
  candle_count: z.number().int(),
  created_at: z.number().int(),
  completed_at: z.number().int().nullable(),
});
export type BacktestRunSummary = z.infer<typeof backtestRunSummarySchema>;

export const validationWindowSchema = z.object({
  windowIndex: z.number().int(),
  trainStartTs: z.number().int(),
  trainEndTs: z.number().int(),
  testStartTs: z.number().int(),
  testEndTs: z.number().int(),
  trainMetrics: backtestMetricsSchema,
  testMetrics: backtestMetricsSchema,
});
export type ValidationWindow = z.infer<typeof validationWindowSchema>;

export const rollingValidationResultSchema = z.object({
  inSampleRatio: z.number().min(0).max(1),
  splitIndex: z.number().int(),
  inSample: backtestMetricsSchema,
  outOfSample: backtestMetricsSchema,
  windows: z.array(validationWindowSchema),
  /** 训练段与测试段严格不重叠且训练段指标未使用测试段数据。 */
  noLeakage: z.boolean(),
  notes: z.array(z.string()),
});
export type RollingValidationResult = z.infer<typeof rollingValidationResultSchema>;

/** 纯类型辅助：OHLCV 序列（供引擎与仓储共用）。 */
export type CandleSeries = OHLCV[];
