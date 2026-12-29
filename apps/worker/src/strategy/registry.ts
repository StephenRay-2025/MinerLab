import {
  DEFAULT_WEIGHTS,
  type AssetClass,
  type OHLCV,
  type RiskVerdict,
  type StrategyDecision,
  type StrategyDescriptor,
  type StrategyId,
  type Ticker,
} from "@memelab/contracts";
import { adaptFeatures } from "./feature-adapter";
import { computeRingScore } from "./ring-score";

/**
 * 多策略注册表框架（ADR-0012 / #81）：
 * - 每个策略是纯确定性函数，只读取 `candles[0..index]`，绝不触碰未来 K 线。
 * - 决策附带可解释因子与版本；同输入 + 同版本 + 同参数结果完全一致。
 * - 风险 REJECT 一律禁止 BUY；SELL 由各策略退出条件决定。
 */
export interface StrategyContext {
  candles: readonly OHLCV[];
  index: number;
  symbol: string;
  assetClass: AssetClass;
  /** 合并注册表默认参数后的数值参数。 */
  params: Record<string, number>;
  riskVerdict?: RiskVerdict;
}

export interface Strategy {
  readonly descriptor: StrategyDescriptor;
  decide(ctx: StrategyContext): StrategyDecision;
}

const num = (params: Record<string, number>, key: string, fallback: number): number => {
  const value = params[key];
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
};

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function baseDecision(
  strategy: Strategy,
  ctx: StrategyContext,
  action: StrategyDecision["action"],
  confidence: number,
  summary: string,
  factors: StrategyDecision["explanation"]["factors"],
): StrategyDecision {
  const candle = ctx.candles[ctx.index];
  return {
    action,
    confidence: clamp01(confidence),
    explanation: { summary, factors },
    strategyId: strategy.descriptor.id,
    version: strategy.descriptor.version,
    symbol: ctx.symbol,
    assetClass: ctx.assetClass,
    ts: candle[0],
  };
}

function candleToTicker(candle: OHLCV, symbol: string): Ticker {
  const [ts, o, h, l, c, v] = candle;
  return {
    symbol,
    source: "binance" as const,
    timestamp: ts,
    open: o,
    high: h,
    low: l,
    close: c,
    last: c,
    volume: v,
    quoteVolume: v * c,
    bid: c * 0.9995,
    ask: c * 1.0005,
    quality: "fresh",
    raw: null,
  };
}

const ALL_CLASSES: AssetClass[] = ["crypto_spot", "crypto_perp", "equity", "derivative"];

const ringScoreStrategy: Strategy = {
  descriptor: {
    id: "ring_score",
    version: "1.0.0",
    displayName: "Ring Score 证据加权",
    description: "复用 v0.5.0 Ring Score 与 Confidence 证据一致性，按阈值生成进出场决策。",
    assetClasses: ALL_CLASSES,
    parameters: {
      entryThreshold: DEFAULT_WEIGHTS.entryThreshold,
      exitThreshold: DEFAULT_WEIGHTS.exitThreshold,
      confidenceMin: DEFAULT_WEIGHTS.confidenceMin,
    },
    requiredIndicators: ["price_momentum", "volume_trend", "spread_quality", "risk_safety"],
    riskVerdictRequired: true,
    deterministic: true,
    explanationFields: ["ringScore", "confidence", "price_momentum"],
  },
  decide(ctx) {
    const candle = ctx.candles[ctx.index];
    const prevPrice = ctx.index > 0 ? ctx.candles[ctx.index - 1][4] : null;
    const snapshot = adaptFeatures({
      tokenId: ctx.symbol,
      scope: "cex",
      ticker: candleToTicker(candle, ctx.symbol),
      riskVerdict: ctx.riskVerdict ?? "PASS",
      observedAt: candle[0],
      previousPrice: prevPrice,
    });
    const score = computeRingScore(snapshot, DEFAULT_WEIGHTS);
    const entryThreshold = num(ctx.params, "entryThreshold", DEFAULT_WEIGHTS.entryThreshold);
    const exitThreshold = num(ctx.params, "exitThreshold", DEFAULT_WEIGHTS.exitThreshold);
    const confidenceMin = num(ctx.params, "confidenceMin", DEFAULT_WEIGHTS.confidenceMin);

    let action: StrategyDecision["action"] = null;
    let summary = "评分处于中性区间，不产生交易决策";
    if (
      ctx.riskVerdict !== "REJECT" &&
      score.ringScore >= entryThreshold &&
      score.confidence >= confidenceMin
    ) {
      action = "BUY";
      summary = `Ring Score ${score.ringScore.toFixed(1)} >= 入场阈值 ${entryThreshold}，证据一致性 ${score.confidence.toFixed(2)}`;
    } else if (score.ringScore <= exitThreshold) {
      action = "SELL";
      summary = `Ring Score ${score.ringScore.toFixed(1)} <= 出场阈值 ${exitThreshold}`;
    }
    const momentum = snapshot.indicators.find((i) => i.name === "price_momentum")?.value ?? 0;
    return baseDecision(this, ctx, action, score.confidence, summary, [
      {
        name: "ringScore",
        value: score.ringScore,
        weight: 0.6,
        direction: score.ringScore >= 50 ? "bullish" : "bearish",
      },
      { name: "confidence", value: score.confidence, weight: 0.25, direction: "neutral" },
      {
        name: "price_momentum",
        value: momentum,
        weight: 0.15,
        direction: momentum >= 50 ? "bullish" : "bearish",
      },
    ]);
  },
};

const momentumBreakoutStrategy: Strategy = {
  descriptor: {
    id: "momentum_breakout",
    version: "1.0.0",
    displayName: "动量突破",
    description: "收盘突破前 N 根高点且放量买入，跌破短期低点卖出。",
    assetClasses: ALL_CLASSES,
    parameters: { lookback: 20, volumeMultiplier: 1.2, exitLookback: 10 },
    requiredIndicators: ["close", "high", "low", "volume"],
    riskVerdictRequired: true,
    deterministic: true,
    explanationFields: ["breakoutPct", "volumeRatio", "exitLevel"],
  },
  decide(ctx) {
    const lookback = Math.max(3, Math.round(num(ctx.params, "lookback", 20)));
    const volumeMultiplier = num(ctx.params, "volumeMultiplier", 1.2);
    const exitLookback = Math.max(2, Math.round(num(ctx.params, "exitLookback", 10)));
    const candle = ctx.candles[ctx.index];
    const close = candle[4];
    const volume = candle[5];
    if (ctx.index < lookback + 1) {
      return baseDecision(this, ctx, null, 0, "历史 K 线不足，动量突破不产生决策", []);
    }
    const window = ctx.candles.slice(ctx.index - lookback, ctx.index);
    const prevHigh = Math.max(...window.map((c) => c[2]));
    const avgVolume = window.reduce((s, c) => s + c[5], 0) / window.length;
    const exitWindow = ctx.candles.slice(ctx.index - exitLookback, ctx.index);
    const exitLow = Math.min(...exitWindow.map((c) => c[3]));
    const breakoutPct = prevHigh > 0 ? ((close - prevHigh) / prevHigh) * 100 : 0;
    const volumeRatio = avgVolume > 0 ? volume / avgVolume : 0;

    let action: StrategyDecision["action"] = null;
    let summary = "未突破前高且未跌破止损位，维持观望";
    if (close < exitLow) {
      action = "SELL";
      summary = `收盘 ${close.toFixed(4)} 跌破 ${exitLookback} 根低点 ${exitLow.toFixed(4)}`;
    } else if (
      ctx.riskVerdict !== "REJECT" &&
      close > prevHigh &&
      volumeRatio >= volumeMultiplier
    ) {
      action = "BUY";
      summary = `突破前 ${lookback} 根高点 ${prevHigh.toFixed(4)}（+${breakoutPct.toFixed(2)}%），量比 ${volumeRatio.toFixed(2)}`;
    }
    return baseDecision(this, ctx, action, clamp01(volumeRatio / 3), summary, [
      {
        name: "breakoutPct",
        value: breakoutPct,
        weight: 0.5,
        direction: breakoutPct > 0 ? "bullish" : "bearish",
      },
      {
        name: "volumeRatio",
        value: volumeRatio,
        weight: 0.35,
        direction: volumeRatio >= volumeMultiplier ? "bullish" : "neutral",
      },
      {
        name: "exitLevel",
        value: exitLow,
        weight: 0.15,
        direction: close < exitLow ? "bearish" : "neutral",
      },
    ]);
  },
};

const meanReversionStrategy: Strategy = {
  descriptor: {
    id: "mean_reversion",
    version: "1.0.0",
    displayName: "均值回归",
    description: "收盘价相对前 N 根均价 z-score 过低买入、回归均值卖出。",
    assetClasses: ALL_CLASSES,
    parameters: { lookback: 20, entryZ: -1.5, exitZ: 0.2 },
    requiredIndicators: ["close", "mean", "stddev"],
    riskVerdictRequired: true,
    deterministic: true,
    explanationFields: ["zScore", "deviationPct", "mean"],
  },
  decide(ctx) {
    const lookback = Math.max(3, Math.round(num(ctx.params, "lookback", 20)));
    const entryZ = num(ctx.params, "entryZ", -1.5);
    const exitZ = num(ctx.params, "exitZ", 0.2);
    const close = ctx.candles[ctx.index][4];
    if (ctx.index < lookback + 1) {
      return baseDecision(this, ctx, null, 0, "历史 K 线不足，均值回归不产生决策", []);
    }
    const window = ctx.candles.slice(ctx.index - lookback, ctx.index).map((c) => c[4]);
    const mean = window.reduce((s, v) => s + v, 0) / window.length;
    const variance = window.reduce((s, v) => s + (v - mean) ** 2, 0) / window.length;
    const stddev = Math.sqrt(variance);
    const zScore = stddev > 1e-12 ? (close - mean) / stddev : 0;
    const deviationPct = mean > 0 ? ((close - mean) / mean) * 100 : 0;

    let action: StrategyDecision["action"] = null;
    let summary = "z-score 位于中性区间，不产生交易决策";
    if (ctx.riskVerdict !== "REJECT" && zScore <= entryZ) {
      action = "BUY";
      summary = `z-score ${zScore.toFixed(2)} <= 入场阈值 ${entryZ}，相对均价偏离 ${deviationPct.toFixed(2)}%`;
    } else if (zScore >= exitZ) {
      action = "SELL";
      summary = `z-score ${zScore.toFixed(2)} >= 回归出场阈值 ${exitZ}`;
    }
    return baseDecision(this, ctx, action, clamp01(Math.abs(zScore) / 3), summary, [
      {
        name: "zScore",
        value: zScore,
        weight: 0.6,
        direction: zScore <= entryZ ? "bullish" : zScore >= exitZ ? "bearish" : "neutral",
      },
      {
        name: "deviationPct",
        value: deviationPct,
        weight: 0.25,
        direction: deviationPct < 0 ? "bullish" : "bearish",
      },
      { name: "mean", value: mean, weight: 0.15, direction: "neutral" },
    ]);
  },
};

const ALL: readonly Strategy[] = [
  ringScoreStrategy,
  momentumBreakoutStrategy,
  meanReversionStrategy,
];

export const STRATEGY_REGISTRY: Readonly<Record<StrategyId, Strategy>> = {
  ring_score: ringScoreStrategy,
  momentum_breakout: momentumBreakoutStrategy,
  mean_reversion: meanReversionStrategy,
};

export function listStrategies(): StrategyDescriptor[] {
  return ALL.map((s) => s.descriptor);
}

export function getStrategy(id: StrategyId): Strategy {
  return STRATEGY_REGISTRY[id];
}

export function strategiesForAssetClass(assetClass: AssetClass): StrategyDescriptor[] {
  return listStrategies().filter((s) => s.assetClasses.includes(assetClass));
}

/** 合并策略默认参数与调用方参数，生成确定性策略签名。 */
export function resolvedParameters(
  id: StrategyId,
  overrides: Record<string, number> = {},
): Record<string, number> {
  const defaults = STRATEGY_REGISTRY[id].descriptor.parameters;
  const numericDefaults: Record<string, number> = {};
  for (const [key, value] of Object.entries(defaults)) {
    if (typeof value === "number") numericDefaults[key] = value;
  }
  return { ...numericDefaults, ...overrides };
}

/** 确定性 FNV-1a 签名：用于验证同输入同版本结果可复现。 */
export function registrySignature(id?: StrategyId, params?: Record<string, number>): string {
  const payload = JSON.stringify(
    id
      ? { descriptor: STRATEGY_REGISTRY[id].descriptor, params: resolvedParameters(id, params) }
      : listStrategies(),
  );
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash = Math.imul(hash ^ payload.charCodeAt(i), 16777619);
  }
  return `strat-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/** 跨策略并行影子运行（纯函数，不产生订单，不写库）。 */
export function runStrategiesParallel(
  ctx: Omit<StrategyContext, "params">,
  ids: readonly StrategyId[],
  overrides: Record<string, number> = {},
): StrategyDecision[] {
  const decisions: StrategyDecision[] = [];
  for (const id of ids) {
    const strategy = getStrategy(id);
    decisions.push(strategy.decide({ ...ctx, params: resolvedParameters(id, overrides) }));
  }
  return decisions;
}
