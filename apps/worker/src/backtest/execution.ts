import {
  type BacktestConfig,
  type BacktestTradeStatus,
  type OHLCV,
  type OrderBookLevel,
  type RiskLimits,
} from "@memelab/contracts";
import {
  checkRiskLimits,
  matchAmm,
  matchCexOrderBook,
  type MatchResult,
} from "../trading/matching";

/**
 * 成交模拟（B004 / ADR-0005）：完全复用 v0.6.0 的 matchCexOrderBook / matchAmm / checkRiskLimits。
 * 手续费、滑点、流动性上限与失败成交均纳入；FAILED 不记账。
 */

export interface ExecutionEnv {
  config: BacktestConfig;
  limits: RiskLimits;
  /** 池/盘口流动性上限（USD）；null 时按 K 线成交额估算。 */
  liquidityUsd: number | null;
  intervalMs: number;
  fillPrice?: (candle: OHLCV, side: "BUY" | "SELL") => number;
  orderBookLevels?: (candle: OHLCV, side: "BUY" | "SELL", execPrice: number) => OrderBookLevel[];
}

export interface OrderIntent {
  side: "BUY" | "SELL";
  candle: OHLCV;
  cash: number;
  positionAmount: number;
  avgPrice: number;
  /** 持仓累计买入手续费（按 amount 比例分摊到平仓）。 */
  positionFee: number;
  entryTs: number | null;
  equity: number;
}

export interface ExecutionOutcome {
  status: BacktestTradeStatus;
  price: number;
  amount: number;
  fee: number;
  realizedPnl: number;
  holdingMs: number | null;
  cashAfter: number;
  positionAfter: number;
  avgPriceAfter: number;
  positionFeeAfter: number;
  reason: string | null;
}

function failed(intent: OrderIntent, reason: string): ExecutionOutcome {
  return {
    status: "FAILED",
    price: 0,
    amount: 0,
    fee: 0,
    realizedPnl: 0,
    holdingMs: null,
    cashAfter: intent.cash,
    positionAfter: intent.positionAmount,
    avgPriceAfter: intent.avgPrice,
    positionFeeAfter: intent.positionFee,
    reason,
  };
}

/** 基于单根 K 线成交额构造 5 档合成盘口，受流动性上限约束。 */
function syntheticLevels(
  candle: OHLCV,
  side: "BUY" | "SELL",
  execPrice: number,
  liquidityUsd: number | null,
): OrderBookLevel[] {
  const liquidity = liquidityUsd ?? candle[5] * candle[4];
  if (!Number.isFinite(liquidity) || liquidity <= 0) return [];
  const perLevelNotional = liquidity / 5;
  const step = execPrice * 0.0005;
  return Array.from({ length: 5 }, (_, i) => {
    const price = side === "BUY" ? execPrice + i * step : Math.max(1e-12, execPrice - i * step);
    return [price, perLevelNotional / price] as OrderBookLevel;
  });
}

/** 执行一次模拟下单；返回成交与账户变更，失败返回 FAILED 且原账户不变。 */
export function simulateExecution(env: ExecutionEnv, intent: OrderIntent): ExecutionOutcome {
  const { config, limits } = env;
  const [ts, open, , , ,] = intent.candle;
  const basePrice = env.fillPrice ? env.fillPrice(intent.candle, intent.side) : open;
  if (!Number.isFinite(basePrice) || basePrice <= 0) {
    return failed(intent, "INVALID_EXECUTION_PRICE");
  }

  // 模型滑点：沿交易方向偏离开盘价，与撮合冲击叠加。
  const quotePrice =
    intent.side === "BUY" ? basePrice * (1 + config.slippage) : basePrice * (1 - config.slippage);

  const risk = checkRiskLimits({
    side: intent.side,
    entryPrice: intent.entryTs != null ? intent.avgPrice : quotePrice,
    currentPrice: quotePrice,
    positionValue: intent.positionAmount * quotePrice,
    accountEquity: intent.equity,
    orderAgeMs: env.intervalMs,
    limits,
  });
  if (risk.action === "REJECT") return failed(intent, risk.reason);

  const liquidityUsd = env.liquidityUsd ?? intent.candle[5] * intent.candle[4];
  const desiredNotional = intent.side === "BUY" ? limits.maxPositionPct * intent.equity : 0;
  let amount = desiredNotional / quotePrice;

  if (intent.side === "BUY") {
    // 现金约束：含手续费，保证现金不为负。
    const maxAffordable = intent.cash / (quotePrice * (1 + limits.feeTaker) + limits.feeFlat);
    amount = Math.min(amount, maxAffordable);
  } else {
    amount = Math.min(amount, intent.positionAmount);
  }
  if (!Number.isFinite(amount) || amount <= 0) return failed(intent, "NO_AVAILABLE_SIZE");

  let match: MatchResult;
  if (config.scope === "solana") {
    match = matchAmm(intent.side, amount, quotePrice, liquidityUsd, limits);
  } else {
    const levels = env.orderBookLevels
      ? env.orderBookLevels(intent.candle, intent.side, quotePrice)
      : syntheticLevels(intent.candle, intent.side, quotePrice, liquidityUsd);
    match = matchCexOrderBook(intent.side, amount, levels, limits);
  }

  if (match.status === "FAILED" || match.filledAmount <= 0 || match.avgPrice <= 0) {
    return failed(intent, "LIQUIDITY_UNAVAILABLE");
  }

  const filled = match.filledAmount;
  const fee = match.totalFee;
  const price = match.avgPrice;

  if (intent.side === "BUY") {
    const cost = filled * price + fee;
    if (cost > intent.cash + 1e-9) return failed(intent, "INSUFFICIENT_CASH");
    const positionAfter = intent.positionAmount + filled;
    const avgPriceAfter =
      positionAfter > 0
        ? (intent.positionAmount * intent.avgPrice + filled * price) / positionAfter
        : 0;
    return {
      status: match.status,
      price,
      amount: filled,
      fee,
      realizedPnl: 0,
      holdingMs: null,
      cashAfter: Math.max(0, intent.cash - cost),
      positionAfter,
      avgPriceAfter,
      positionFeeAfter: intent.positionFee + fee,
      reason: match.status === "PARTIALLY_FILLED" ? "PARTIAL_LIQUIDITY" : null,
    };
  }

  // SELL：按平仓比例分摊买入手续费，计算已实现盈亏。
  const ratio = intent.positionAmount > 0 ? Math.min(1, filled / intent.positionAmount) : 0;
  const allocatedBuyFee = intent.positionFee * ratio;
  const proceeds = filled * price - fee;
  const costBasis = filled * intent.avgPrice + allocatedBuyFee;
  const realizedPnl = proceeds - costBasis;
  const positionAfter = Math.max(0, intent.positionAmount - filled);
  const positionFeeAfter = Math.max(0, intent.positionFee - allocatedBuyFee);

  return {
    status: match.status,
    price,
    amount: filled,
    fee,
    realizedPnl,
    holdingMs: intent.entryTs != null ? ts - intent.entryTs : null,
    cashAfter: intent.cash + proceeds,
    positionAfter,
    avgPriceAfter: positionAfter > 0 ? intent.avgPrice : 0,
    positionFeeAfter,
    reason: match.status === "PARTIALLY_FILLED" ? "PARTIAL_LIQUIDITY" : null,
  };
}
