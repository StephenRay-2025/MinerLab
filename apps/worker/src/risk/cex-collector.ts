import type { RiskInput } from "@memelab/contracts";
import { fetchJson, type FetchLike } from "../providers";

/**
 * CEX 风险项采集（R003）：上市/交易状态、价差、订单簿深度、成交量、波动。
 * 解析为规整 observations；无法获取的项不写入 -> 引擎保守化。
 */

const BASE = "https://api.binance.com/api/v3";

interface Ticker24h {
  symbol: string;
  bidPrice: string;
  askPrice: string;
  quoteVolume: string;
  priceChangePercent: string;
  closeTime: number;
}
interface Depth {
  bids: [string, string][];
  asks: [string, string][];
}

export interface CexRiskContext {
  base: string;
  quote: string;
  observedAt: number;
}

/** 纯解析：ticker + depth -> observations。spread 以比例表示（ask-bid）/mid。 */
export function parseCexRisk(
  ticker: Ticker24h | null,
  depth: Depth | null,
  ctx: CexRiskContext,
): RiskInput {
  const observations: RiskInput["observations"] = {};
  observations.cex_trading_status = ticker ? "TRADING" : "UNKNOWN";

  if (ticker) {
    const bid = Number(ticker.bidPrice);
    const ask = Number(ticker.askPrice);
    if (Number.isFinite(bid) && Number.isFinite(ask) && ask > 0) {
      const mid = (bid + ask) / 2;
      observations.cex_spread = mid > 0 ? (ask - bid) / mid : null;
    }
    const volume = Number(ticker.quoteVolume);
    if (Number.isFinite(volume)) observations.cex_volume_24h = volume;
    const change = Number(ticker.priceChangePercent);
    if (Number.isFinite(change)) observations.cex_volatility = Math.abs(change) / 100;
  }

  if (depth) {
    const bidDepth = depth.bids.slice(0, 10).reduce((s, [p, a]) => s + Number(p) * Number(a), 0);
    const askDepth = depth.asks.slice(0, 10).reduce((s, [p, a]) => s + Number(p) * Number(a), 0);
    if (Number.isFinite(bidDepth) && Number.isFinite(askDepth)) {
      observations.cex_book_depth = Math.min(bidDepth, askDepth);
    }
  }

  return {
    tokenId: `cex:${ctx.base.toUpperCase()}/${ctx.quote.toUpperCase()}`,
    scope: "cex",
    observations,
    observedAt: ctx.observedAt,
  };
}

export async function collectCexRisk(
  fetchImpl: FetchLike,
  ctx: CexRiskContext,
  timeoutMs = 10_000,
): Promise<RiskInput> {
  const symbol = `${ctx.base}${ctx.quote}`.toUpperCase();
  const http = {
    source: "binance",
    timeoutMs,
    maxAttempts: 3,
    backoffBaseMs: 200,
    now: () => ctx.observedAt,
  };

  let ticker: Ticker24h | null = null;
  let depth: Depth | null = null;
  try {
    ticker = await fetchJson<Ticker24h>(
      `${BASE}/ticker/24hr?symbol=${encodeURIComponent(symbol)}`,
      fetchImpl,
      http,
    );
  } catch {
    ticker = null;
  }
  try {
    depth = await fetchJson<Depth>(
      `${BASE}/depth?symbol=${encodeURIComponent(symbol)}&limit=20`,
      fetchImpl,
      http,
    );
  } catch {
    depth = null;
  }

  return parseCexRisk(ticker, depth, ctx);
}
