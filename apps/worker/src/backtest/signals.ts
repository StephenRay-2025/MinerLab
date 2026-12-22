import {
  DEFAULT_WEIGHTS,
  type BacktestConfig,
  type FeatureSnapshot,
  type OHLCV,
  type RiskVerdict,
  type ScoreResult,
  type StrategyWeights,
  type Ticker,
} from "@memelab/contracts";
import { defaultStrategy } from "../strategy/default-strategy";
import { adaptFeatures } from "../strategy/feature-adapter";
import { computeRingScore } from "../strategy/ring-score";

/**
 * 历史信号重建（B003 / ADR-0004）：复用 v0.5.0 的策略纯函数与特征适配器，
 * 保证回测与影子运行口径一致。本模块只读取 candles[0..index]，不触碰未来数据。
 */

const CEX_SPREAD = 0.0005;

/** 由单根 OHLCV 构造 v0.5.0 特征适配所需的 Ticker（CEX 价差为固定模型假设）。 */
export function candleToTicker(candle: OHLCV, config: BacktestConfig): Ticker {
  const [ts, o, h, l, c, v] = candle;
  const spread = config.scope === "cex" ? CEX_SPREAD : 0;
  return {
    symbol: config.symbol,
    source: config.source,
    timestamp: ts,
    open: o,
    high: h,
    low: l,
    close: c,
    last: c,
    volume: v,
    quoteVolume: v * c,
    bid: c * (1 - spread / 2),
    ask: c * (1 + spread / 2),
    quality: "fresh",
    raw: null,
  };
}

export interface ReconstructedDecision {
  action: "BUY" | "SELL" | null;
  snapshot: FeatureSnapshot;
  score: ScoreResult;
}

/**
 * 用第 index 根及其之前的数据重建决策信号。
 * 返回值只包含该根 K 线可见信息；执行时点由引擎按 shift(1) 推迟到 index+1。
 */
export function reconstructDecision(
  candles: readonly OHLCV[],
  index: number,
  config: BacktestConfig,
  weights: StrategyWeights = DEFAULT_WEIGHTS,
  riskVerdict: RiskVerdict = "PASS",
): ReconstructedDecision {
  const candle = candles[index];
  const previousPrice = index > 0 ? candles[index - 1][4] : null;
  const snapshot = adaptFeatures({
    tokenId: config.symbol,
    scope: config.scope,
    ticker: candleToTicker(candle, config),
    riskVerdict,
    observedAt: candle[0],
    previousPrice,
  });
  const score = computeRingScore(snapshot, weights);

  const entry = defaultStrategy.populateEntryTrend(
    snapshot,
    score,
    weights.entryThreshold,
    weights.confidenceMin,
  );
  if (entry) return { action: "BUY", snapshot, score };

  const exit = defaultStrategy.populateExitTrend(snapshot, score, weights.exitThreshold);
  if (exit) return { action: "SELL", snapshot, score };

  return { action: null, snapshot, score };
}
