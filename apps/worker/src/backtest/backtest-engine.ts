import {
  DEFAULT_RISK_LIMITS,
  DEFAULT_WEIGHTS,
  ENGINE_VERSION,
  type BacktestConfig,
  type BacktestMetrics,
  type BacktestReport,
  type BacktestTrade,
  type BaselineComparison,
  type DataCoverageReport,
  type EquityPoint,
  type OHLCV,
  type OrderBookLevel,
  type RiskLimits,
  type RiskVerdict,
  type StrategyWeights,
} from "@memelab/contracts";
import { analyzeDataCoverage, parseIntervalMs, sortCandles } from "./coverage";
import { simulateExecution, type ExecutionEnv } from "./execution";
import { computeBacktestMetrics, computeBaselineReturnPct, computePeriodsPerYear } from "./metrics";
import { buildBacktestReport } from "./report";
import { reconstructDecision } from "./signals";

/**
 * 逐根循环回测引擎（B002 / ADR-0007）：纯函数、无 I/O、可重复。
 * 严格 shift(1) 语义：第 i 根产生的信号只能在第 i+1 根以开盘价（或 fillPrice）成交；
 * 前 startupCandleCount 根不产生信号与成交；同一时刻不重复持仓；现金与仓位守恒。
 * 禁止用第 i 根 close 生成信号并在第 i 根成交。
 */

/** 回测默认风控：保留 v0.6.0 仓位上限与费率，放宽止损/止盈/超时以免默认阻断信号。 */
export const DEFAULT_BACKTEST_RISK_LIMITS: RiskLimits = {
  ...DEFAULT_RISK_LIMITS,
  stopLossPct: 10,
  takeProfitPct: 1000,
  orderTimeoutMs: 86_400_000,
};

export interface BacktestEngineOptions {
  weights?: StrategyWeights;
  riskLimits?: RiskLimits;
  /** 静态风险结论；未提供时默认 PASS（并在报告限制中披露）。 */
  riskVerdict?: RiskVerdict;
  /** 历史风险快照查询（按 K 线时间戳）；优先于静态 riskVerdict。 */
  riskVerdictAt?: (ts: number) => RiskVerdict;
  /** 流动性上限（USD）；null 时按 K 线成交额估算。 */
  liquidityUsd?: number | null;
  /** 自定义成交价函数：默认使用成交 K 线（i+1）的 open。 */
  fillPrice?: (candle: OHLCV, side: "BUY" | "SELL") => number;
  /** 自定义 CEX 合成盘口档位。 */
  orderBookLevels?: (candle: OHLCV, side: "BUY" | "SELL", execPrice: number) => OrderBookLevel[];
  /** 1/N 基线标的集合；默认仅当前回测标的序列。 */
  baselineCandleSets?: readonly (readonly OHLCV[])[];
  /** 基线标的名称（与 baselineCandleSets 一一对应）。 */
  baselineSymbols?: readonly string[];
  intervalMs?: number;
  runId?: string;
  /** 报告生成时间戳；默认取 config.endTs 以保证可重复性。 */
  generatedAt?: number;
  /** 自定义纯函数决策源（如策略注册表）；未提供时沿用 ADR-0004 Ring Score 口径。 */
  strategyDecision?: (
    candles: readonly OHLCV[],
    index: number,
    config: BacktestConfig,
  ) => { action: "BUY" | "SELL" | null };
}

export interface BacktestRunResult {
  runId: string;
  config: BacktestConfig;
  trades: BacktestTrade[];
  equityCurve: EquityPoint[];
  coverage: DataCoverageReport;
  metrics: BacktestMetrics;
  baseline: BaselineComparison;
  report: BacktestReport;
  engineVersion: typeof ENGINE_VERSION;
}

/** 基于配置生成确定性 runId（FNV-1a），避免随机数破坏可重复性。 */
function deterministicRunId(config: BacktestConfig, options: BacktestEngineOptions): string {
  if (options.runId) return options.runId;
  const input = JSON.stringify(config);
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  }
  return `bt-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function runBacktest(
  config: BacktestConfig,
  candles: readonly OHLCV[],
  options: BacktestEngineOptions = {},
): BacktestRunResult {
  const ordered = sortCandles(candles);
  const intervalMs = options.intervalMs ?? parseIntervalMs(config.interval);
  const periodsPerYear = computePeriodsPerYear(intervalMs);
  const coverage = analyzeDataCoverage(ordered, intervalMs, {
    intervalMs,
    startupCandleCount: config.startupCandleCount,
  });
  const runId = deterministicRunId(config, options);
  const weights = options.weights ?? DEFAULT_WEIGHTS;
  const limits = options.riskLimits ?? DEFAULT_BACKTEST_RISK_LIMITS;
  const env: ExecutionEnv = {
    config,
    limits,
    liquidityUsd: options.liquidityUsd ?? null,
    intervalMs,
    fillPrice: options.fillPrice,
    orderBookLevels: options.orderBookLevels,
  };

  let cash = config.initialCash;
  let positionAmount = 0;
  let avgPrice = 0;
  let positionFee = 0;
  let entryTs: number | null = null;
  let peak = 0;
  /** shift(1) 挂起决策：第 i 根生成，第 i+1 根执行。 */
  let pending: { action: "BUY" | "SELL"; signalTs: number } | null = null;

  const trades: BacktestTrade[] = [];
  const equityCurve: EquityPoint[] = [];
  const extraLimitations: string[] = [];
  if (!options.riskVerdictAt && options.riskVerdict == null) {
    extraLimitations.push(
      "未提供逐点历史风险快照，信号重建统一采用静态风险结论 PASS；与影子运行逐点风险结论可能存在差异。",
    );
  }

  for (let i = 0; i < ordered.length; i++) {
    const candle = ordered[i];
    const [ts, open, , , close] = candle;

    // 1) shift(1)：执行上一根 K 线产生的挂起决策（使用本根 open，绝不使用本根 close）。
    if (i >= config.startupCandleCount && pending) {
      const { action, signalTs } = pending;
      pending = null;
      // 同一时刻不重复持仓：已有仓位忽略 BUY，空仓忽略 SELL。
      const valid = action === "BUY" ? positionAmount <= 1e-12 : positionAmount > 1e-12;
      if (valid) {
        const equityBefore = cash + positionAmount * open;
        const outcome = simulateExecution(env, {
          side: action,
          candle,
          cash,
          positionAmount,
          avgPrice,
          positionFee,
          entryTs,
          equity: equityBefore,
        });
        if (outcome.status !== "FAILED" && outcome.amount > 0) {
          cash = outcome.cashAfter;
          positionAmount = outcome.positionAfter;
          avgPrice = outcome.avgPriceAfter;
          positionFee = outcome.positionFeeAfter;
          entryTs = action === "BUY" ? ts : positionAmount > 1e-12 ? entryTs : null;
          if (positionAmount <= 1e-12) {
            positionAmount = 0;
            avgPrice = 0;
            positionFee = 0;
            entryTs = null;
          }
        }
        trades.push({
          tradeId: `${runId}-t${trades.length + 1}`,
          runId,
          symbol: config.symbol,
          source: config.source,
          side: action,
          signalTs,
          ts,
          price: outcome.price,
          amount: outcome.amount,
          fee: outcome.fee,
          status: outcome.status,
          realizedPnl: outcome.realizedPnl,
          holdingMs: outcome.holdingMs,
          cashAfter: cash,
          positionAfter: positionAmount,
          avgPriceAfter: avgPrice,
          reason: outcome.reason,
        });
      }
    }

    // 2) 本根收盘估值与回撤（现金 + 持仓 × 本根 close）。
    const equity = cash + positionAmount * close;
    peak = Math.max(peak, equity);
    equityCurve.push({
      ts,
      equity,
      cash,
      positionAmount,
      price: close,
      drawdownPct: peak > 0 ? ((peak - equity) / peak) * 100 : 0,
    });

    // 3) 仅用本根及之前数据生成下一根决策；startup 期内不生成。
    if (i >= config.startupCandleCount) {
      const verdict = options.riskVerdictAt
        ? options.riskVerdictAt(ts)
        : (options.riskVerdict ?? "PASS");
      const decision = options.strategyDecision
        ? options.strategyDecision(ordered, i, config)
        : reconstructDecision(ordered, i, config, weights, verdict);
      pending = decision.action ? { action: decision.action, signalTs: ts } : null;
    }
  }

  const baselineSets = options.baselineCandleSets ?? [ordered];
  const baseline: BaselineComparison = {
    method: "1/N equal-weight buy & hold",
    symbols: options.baselineSymbols ? [...options.baselineSymbols] : [config.symbol],
    returnPct: computeBaselineReturnPct(baselineSets),
    excessReturnPct: 0,
  };
  const metrics = computeBacktestMetrics({
    initialCash: config.initialCash,
    equityCurve,
    trades,
    baselineReturnPct: baseline.returnPct,
    periodsPerYear,
  });
  baseline.excessReturnPct = metrics.totalReturnPct - baseline.returnPct;

  const report = buildBacktestReport({
    runId,
    generatedAt: options.generatedAt ?? config.endTs,
    config,
    coverage,
    metrics,
    baseline,
    extraLimitations,
  });

  return {
    runId,
    config,
    trades,
    equityCurve,
    coverage,
    metrics,
    baseline,
    report,
    engineVersion: ENGINE_VERSION,
  };
}
