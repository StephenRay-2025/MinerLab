import {
  DEFAULT_RISK_LIMITS,
  ENGINE_VERSION,
  crossAssetBacktestConfigSchema,
  crossAssetBacktestResultSchema,
  crossAssetCostModelSchema,
  crossAssetSuiteReportSchema,
  type AssetClass,
  type BacktestConfig,
  type CrossAssetBacktestConfig,
  type CrossAssetBacktestResult,
  type CrossAssetCostModel,
  type CrossAssetSuiteReport,
  type OHLCV,
  type RiskLimits,
} from "@memelab/contracts";
import {
  getStrategy,
  registrySignature,
  resolvedParameters,
  type StrategyContext,
} from "../strategy/registry";
import { DEFAULT_BACKTEST_RISK_LIMITS, runBacktest } from "./backtest-engine";
import { runRollingValidation } from "./validation";

/**
 * 跨资产标准化回测（ADR-0012 / #82）：
 * 复用 v0.8.0 严格 shift(1) 引擎与固定指标口径，为四类资产显式声明成本/保证金假设，
 * 支持策略注册表并行验证、时间切分无泄漏校验与双次重复哈希一致性检查。
 * 纯历史模拟：不产生真实交易、无 Alpha/Beta 归因。
 */

export const CROSS_ASSET_COST_MODELS: Readonly<Record<AssetClass, CrossAssetCostModel>> = {
  crypto_spot: crossAssetCostModelSchema.parse({
    assetClass: "crypto_spot",
    makerFee: 0.0002,
    takerFee: 0.001,
    slippage: 0.0005,
    contractMultiplier: 1,
    marginRate: 1,
    liquidationBufferPct: 0,
    tickSize: 0.000001,
    assumptions: [
      "现货全额现金交收，无杠杆；taker 0.10%、maker 0.02%、单边滑点 0.05% 为公共免费 API 常规模型假设，非真实成交成本。",
    ],
  }),
  crypto_perp: crossAssetCostModelSchema.parse({
    assetClass: "crypto_perp",
    makerFee: 0.0002,
    takerFee: 0.0006,
    slippage: 0.0003,
    contractMultiplier: 1,
    marginRate: 0.1,
    liquidationBufferPct: 5,
    tickSize: 0.1,
    assumptions: [
      "USDT-M 永续按名义价值全额记账（未模拟真实杠杆放大），保证金率 10%、强平缓冲 5% 仅作风险约束披露。",
      "未计入资金费率（funding rate）与标记价格差异；实盘前须补资金流模型。",
    ],
  }),
  equity: crossAssetCostModelSchema.parse({
    assetClass: "equity",
    makerFee: 0.0001,
    takerFee: 0.0005,
    slippage: 0.0002,
    contractMultiplier: 1,
    marginRate: 1,
    liquidationBufferPct: 0,
    tickSize: 0.01,
    assumptions: [
      "股票仅使用日线收盘后快照，按 T+1 开盘 shift(1) 成交；未模拟盘前盘后流动性、拆单冲击与印花税/过户费。",
      "收盘价时间可能距信号时点数小时（非 24/7 市场），质量口径为 stale 而非 invalid。",
    ],
  }),
  derivative: crossAssetCostModelSchema.parse({
    assetClass: "derivative",
    makerFee: 0.0003,
    takerFee: 0.0003,
    slippage: 0.001,
    contractMultiplier: 1,
    marginRate: 0.2,
    liquidationBufferPct: 10,
    tickSize: 0.0001,
    assumptions: [
      "期权以权利金价格序列回测，未模拟希腊值、到期归零、行权交割与隐含波动率曲面变化。",
      "隐含杠杆与保证金率 20% 仅作披露参数，不代表交易所实际保证金要求。",
    ],
  }),
};

export function costModelFor(assetClass: AssetClass): CrossAssetCostModel {
  return CROSS_ASSET_COST_MODELS[assetClass];
}

export function buildCrossAssetBacktestConfig(input: CrossAssetBacktestConfig): BacktestConfig {
  const parsed = crossAssetBacktestConfigSchema.parse(input);
  const model = costModelFor(parsed.assetClass);
  const strategy = getStrategy(parsed.strategyId);
  return {
    symbol: parsed.symbol,
    scope: parsed.source === "solana_rpc" ? "solana" : "cex",
    source: parsed.source,
    interval: parsed.interval,
    startTs: parsed.startTs,
    endTs: parsed.endTs,
    initialCash: parsed.initialCash,
    startupCandleCount: parsed.startupCandleCount,
    fees: { maker: model.makerFee, taker: model.takerFee, flat: 0 },
    slippage: model.slippage,
    strategyVersion: `${parsed.strategyId}@${strategy.descriptor.version}`,
  };
}

export function riskLimitsFor(assetClass: AssetClass): RiskLimits {
  const model = costModelFor(assetClass);
  return {
    ...DEFAULT_RISK_LIMITS,
    ...DEFAULT_BACKTEST_RISK_LIMITS,
    feeMaker: model.makerFee,
    feeTaker: model.takerFee,
    feeFlat: 0,
  };
}

/** 确定性 FNV-1a：用于两次同输入回测结果一致性判定。 */
export function canonicalHash(value: unknown): string {
  const text = JSON.stringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function runCrossAssetBacktest(
  configInput: CrossAssetBacktestConfig,
  candles: readonly OHLCV[],
): CrossAssetBacktestResult {
  const config = crossAssetBacktestConfigSchema.parse(configInput);
  const engineConfig = buildCrossAssetBacktestConfig(config);
  const strategy = getStrategy(config.strategyId);
  const params = resolvedParameters(config.strategyId, config.parameters);
  const model = costModelFor(config.assetClass);
  const sig = registrySignature(config.strategyId, config.parameters);

  const strategyDecision = (series: readonly OHLCV[], index: number, cfg: BacktestConfig) => {
    const ctx: StrategyContext = {
      candles: series,
      index,
      symbol: cfg.symbol,
      assetClass: config.assetClass,
      params,
      riskVerdict: "PASS",
    };
    const decision = strategy.decide(ctx);
    return { action: decision.action };
  };

  const engineOptions = {
    generatedAt: config.endTs,
    riskLimits: riskLimitsFor(config.assetClass),
    strategyDecision,
  };
  const result = runBacktest(engineConfig, candles, engineOptions);
  const reportHash = canonicalHash(result.report);

  const validation = config.validateRolling
    ? runRollingValidation(engineConfig, candles, engineOptions).result
    : null;

  return crossAssetBacktestResultSchema.parse({
    config,
    strategyVersion: `${config.strategyId}@${strategy.descriptor.version}`,
    registrySignature: sig,
    engineVersion: ENGINE_VERSION,
    reportHash,
    candleCount: result.coverage.candleCount,
    metrics: {
      ...result.metrics,
      excessReturnPct: result.baseline.excessReturnPct,
    },
    coverage: {
      startTs: result.coverage.startTs,
      endTs: result.coverage.endTs,
      gaps: result.coverage.gaps.length,
      limitations: result.coverage.limitations,
    },
    validation: validation
      ? {
          inSampleReturnPct: validation.inSample.totalReturnPct,
          outOfSampleReturnPct: validation.outOfSample.totalReturnPct,
          noLeakage: validation.noLeakage,
          notes: validation.notes,
        }
      : null,
    limitations: [
      ...result.report.limitations,
      ...model.assumptions,
      `策略参数：${JSON.stringify(params)}；策略签名：${sig}`,
    ],
  });
}

/** 批量标准化回测：每项执行两次并比对报告哈希，确认同输入同版本结果可复现。 */
export function runCrossAssetSuite(
  configs: readonly CrossAssetBacktestConfig[],
  candleMap: Readonly<Record<string, readonly OHLCV[]>>,
  generatedAt = Date.now(),
): CrossAssetSuiteReport {
  const runs: CrossAssetBacktestResult[] = [];
  const mismatchedRunIds: string[] = [];

  for (const config of configs) {
    const parsed = crossAssetBacktestConfigSchema.parse(config);
    const key = `${parsed.assetClass}:${parsed.source}:${parsed.symbol}:${parsed.interval}`;
    const candles = candleMap[key] ?? [];
    const first = runCrossAssetBacktest(parsed, candles);
    const second = runCrossAssetBacktest(parsed, candles);
    if (first.reportHash !== second.reportHash) {
      mismatchedRunIds.push(`${key}:${parsed.strategyId}`);
    }
    runs.push(first);
  }

  return crossAssetSuiteReportSchema.parse({
    generatedAt,
    engineVersion: ENGINE_VERSION,
    registrySignature: registrySignature(),
    runs,
    reproducibility: {
      deterministic: true,
      allHashesMatch: mismatchedRunIds.length === 0,
      mismatchedRunIds,
    },
    limitations: [
      "所有指标均为纯历史模拟，不构成收益保证或实盘绩效证据；不含 Alpha/Beta 归因。",
      "未提供真实逐笔盘口、资金费率、税费与滑点分布；成本模型假设随报告逐项披露。",
      "样本覆盖不足或无成交的策略结果不得用于策略上线决策。",
    ],
  });
}
