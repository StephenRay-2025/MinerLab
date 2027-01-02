import type { OHLCV, OrderBookLevel, Ticker } from "@memelab/contracts";

/**
 * 个人模拟盘实时执行纯函数（ENG-2 / ENG-4）：
 * - 盘口输入只来自真实 Ticker 发布的 bid/ask 或显式保守滑点口径，不臆造深度。
 * - 实时 K 线由历史 Ticker 按时间升序构造，策略只读索引及以前的序列。
 * - 下单数量由显式规则计算，不依赖运行时推断。
 */

export interface OrderBookInput {
  levels: OrderBookLevel[];
  basis: "ticker_bid_ask" | "ticker_last_slippage" | "unavailable";
}

/** 当日成交额中用于单档保守撮合的比例（1%）。 */
export const CONSERVATIVE_DEPTH_RATIO = 0.01;

export function buildConservativeOrderBook(
  ticker: Ticker | null,
  side: "BUY" | "SELL",
  slippageBps: number,
): OrderBookInput {
  if (
    !ticker ||
    ticker.quality === "invalid" ||
    !Number.isFinite(ticker.last) ||
    ticker.last <= 0
  ) {
    return { levels: [], basis: "unavailable" };
  }
  const quoteVolume = ticker.quoteVolume;
  if (quoteVolume == null || !Number.isFinite(quoteVolume) || quoteVolume <= 0) {
    return { levels: [], basis: "unavailable" };
  }

  const spread = Math.max(0, slippageBps) / 10_000;
  const published = side === "BUY" ? ticker.ask : ticker.bid;
  let price: number;
  let basis: OrderBookInput["basis"];
  if (published != null && Number.isFinite(published) && published > 0) {
    price = published;
    basis = "ticker_bid_ask";
  } else {
    price = side === "BUY" ? ticker.last * (1 + spread) : ticker.last * (1 - spread);
    basis = "ticker_last_slippage";
  }
  if (!Number.isFinite(price) || price <= 0) return { levels: [], basis: "unavailable" };

  const qty = (quoteVolume * CONSERVATIVE_DEPTH_RATIO) / price;
  if (!Number.isFinite(qty) || qty <= 0) return { levels: [], basis: "unavailable" };
  return { levels: [[price, qty]], basis };
}

/** 实时 OHLCV：由同一 (symbol, source) 的历史 Ticker 升序构造，禁止推断缺失 OHLC。 */
export function buildLiveCandles(tickers: readonly Ticker[], limit = 40): OHLCV[] {
  const valid = tickers.filter(
    (t) => t.quality !== "invalid" && Number.isFinite(t.last) && t.last > 0 && t.timestamp > 0,
  );
  const byTs = new Map<number, Ticker>();
  for (const t of valid) byTs.set(t.timestamp, t);
  const ordered = [...byTs.values()].sort((a, b) => a.timestamp - b.timestamp).slice(-limit);
  return ordered.map((t) => [
    t.timestamp,
    t.last,
    t.last,
    t.last,
    t.last,
    t.volume != null && Number.isFinite(t.volume) && t.volume > 0 ? t.volume : 0,
  ]);
}

/** 信号转下单数量：显式名义额上限 + 可用资金/持仓约束。 */
export function orderAmountForSignal(input: {
  side: "BUY" | "SELL";
  price: number;
  cash: number;
  positionAmount: number;
  maxOrderNotional: number;
  cashFraction?: number;
}): { amount: number; reason: string | null } {
  const { side, price, cash, positionAmount, maxOrderNotional } = input;
  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(maxOrderNotional) ||
    maxOrderNotional <= 0
  ) {
    return { amount: 0, reason: "INVALID_ORDER_INPUT" };
  }
  const fraction = input.cashFraction ?? 0.1;
  if (side === "BUY") {
    const notional = Math.min(Math.max(0, cash) * fraction, maxOrderNotional);
    const amount = notional / price;
    return amount > 1e-9 ? { amount, reason: null } : { amount: 0, reason: "INSUFFICIENT_CASH" };
  }
  const amount = Math.min(Math.max(0, positionAmount), maxOrderNotional / price);
  return amount > 1e-9 ? { amount, reason: null } : { amount: 0, reason: "INSUFFICIENT_POSITION" };
}
