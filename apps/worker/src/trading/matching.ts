import type { OrderBookLevel, RiskLimits } from "@memelab/contracts";

/**
 * 模拟撮合引擎（T003-T005 / ADR-0005）：CEX 订单簿穿价逐档撮合 与 Solana AMM 报价+滑点撮合分开实现。
 * 纯函数，无 I/O、无网络、无真实交易路径。
 */

export interface FillLeg {
  price: number;
  amount: number;
  fee: number;
  liquidity: number;
}

export interface MatchResult {
  fills: FillLeg[];
  filledAmount: number;
  totalFee: number;
  avgPrice: number;
  status: "FILLED" | "PARTIALLY_FILLED" | "FAILED";
}

const feeFor = (price: number, amount: number, isMaker: boolean, limits: RiskLimits): number => {
  const rate = isMaker ? limits.feeMaker : limits.feeTaker;
  return price * amount * rate + limits.feeFlat;
};

/**
 * CEX 按盘口穿价逐档撮合：BUY 吃 asks（由低到高），SELL 吃 bids（由高到低）。
 * 受 availableLiquidity 限制，可能产生部分成交。
 */
export function matchCexOrderBook(
  side: "BUY" | "SELL",
  amount: number,
  levels: OrderBookLevel[],
  limits: RiskLimits,
): MatchResult {
  const sorted = [...levels].sort((a, b) => (side === "BUY" ? a[0] - b[0] : b[0] - a[0]));
  const fills: FillLeg[] = [];
  let remaining = amount;
  let totalFee = 0;
  let cost = 0;

  for (const [price, levelAmount] of sorted) {
    if (remaining <= 0) break;
    if (!Number.isFinite(price) || !Number.isFinite(levelAmount) || price <= 0 || levelAmount <= 0)
      continue;
    const take = Math.min(remaining, levelAmount);
    const fee = feeFor(price, take, false, limits);
    fills.push({ price, amount: take, fee, liquidity: levelAmount });
    remaining -= take;
    cost += price * take;
    totalFee += fee;
  }

  const filledAmount = amount - remaining;
  const status = filledAmount <= 0 ? "FAILED" : remaining > 1e-9 ? "PARTIALLY_FILLED" : "FILLED";
  return {
    fills,
    filledAmount,
    totalFee,
    avgPrice: filledAmount > 0 ? cost / filledAmount : 0,
    status,
  };
}

/**
 * Solana AMM 按报价 + 滑点成交（无订单簿）：恒定乘积近似，价格冲击 = 交易量 / 池流动性。
 * 流动性不足或报价非法时返回 FAILED，绝不臆造成交。
 */
export function matchAmm(
  side: "BUY" | "SELL",
  amount: number,
  quotePrice: number,
  liquidityUsd: number | null,
  limits: RiskLimits,
): MatchResult {
  if (!Number.isFinite(quotePrice) || quotePrice <= 0 || !Number.isFinite(amount) || amount <= 0) {
    return { fills: [], filledAmount: 0, totalFee: 0, avgPrice: 0, status: "FAILED" };
  }
  if (liquidityUsd == null || !Number.isFinite(liquidityUsd) || liquidityUsd <= 0) {
    return { fills: [], filledAmount: 0, totalFee: 0, avgPrice: 0, status: "FAILED" };
  }

  const notional = quotePrice * amount;
  // 流动性限制：单笔不得超过池流动性的 10%，超出部分部分成交。
  const maxNotional = liquidityUsd * 0.1;
  const fillNotional = Math.min(notional, maxNotional);
  const filledAmount = fillNotional / quotePrice;
  if (filledAmount <= 0) {
    return { fills: [], filledAmount: 0, totalFee: 0, avgPrice: 0, status: "FAILED" };
  }

  // 价格冲击（滑点）：沿交易方向偏离报价。
  const impact = fillNotional / liquidityUsd;
  const executedPrice = side === "BUY" ? quotePrice * (1 + impact) : quotePrice * (1 - impact);
  const fee = feeFor(executedPrice, filledAmount, false, limits);

  return {
    fills: [{ price: executedPrice, amount: filledAmount, fee, liquidity: liquidityUsd }],
    filledAmount,
    totalFee: fee,
    avgPrice: executedPrice,
    status: fillNotional < notional - 1e-9 ? "PARTIALLY_FILLED" : "FILLED",
  };
}

/** 风控：止损/止盈/超时/仓位限制，纯判定。 */
export interface RiskCheckInput {
  side: "BUY" | "SELL";
  entryPrice: number;
  currentPrice: number;
  positionValue: number;
  accountEquity: number;
  orderAgeMs: number;
  limits: RiskLimits;
}

export type RiskCheckResult =
  | { action: "ALLOW" }
  | { action: "REJECT"; reason: "STOP_LOSS" | "TAKE_PROFIT" | "TIMEOUT" | "POSITION_LIMIT" };

export function checkRiskLimits(input: RiskCheckInput): RiskCheckResult {
  const { side, entryPrice, currentPrice, limits } = input;
  if (entryPrice <= 0 || currentPrice <= 0) return { action: "ALLOW" };

  const change =
    side === "BUY"
      ? (currentPrice - entryPrice) / entryPrice
      : (entryPrice - currentPrice) / entryPrice;

  if (change <= -limits.stopLossPct) return { action: "REJECT", reason: "STOP_LOSS" };
  if (change >= limits.takeProfitPct) return { action: "REJECT", reason: "TAKE_PROFIT" };
  if (input.orderAgeMs > limits.orderTimeoutMs) return { action: "REJECT", reason: "TIMEOUT" };
  if (
    input.accountEquity > 0 &&
    input.positionValue / input.accountEquity > limits.maxPositionPct
  ) {
    return { action: "REJECT", reason: "POSITION_LIMIT" };
  }
  return { action: "ALLOW" };
}
