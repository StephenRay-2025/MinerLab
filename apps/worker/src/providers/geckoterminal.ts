import {
  assessQuality,
  normalizeSymbol,
  tickerSchema,
  type OHLCV,
  type OrderBook,
  type Ticker,
  type Trade,
} from "@memelab/contracts";
import { InvalidResponse } from "./errors";
import { fetchJson } from "./http";
import { sanitizeRaw } from "./sanitize";
import {
  type OHLCVRequest,
  type OrderBookRequest,
  type Provider,
  type ProviderRequest,
  type TickerRequest,
  type TradesRequest,
  unsupported,
} from "./types";

const BASE = "https://api.geckoterminal.com/api/v2/networks/solana";
const SOURCE = "geckoterminal" as const;

const describe = {
  id: SOURCE,
  displayName: "GeckoTerminal",
  assetClass: "crypto_spot",
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 25,
} as const;

interface GeckoAttributes {
  base_token_symbol: string;
  quote_token_symbol: string;
  price_usd: string | null;
  volume_usd: { h24?: string } | null;
  reserves_usd: string | null;
  pool_created_at: string | null;
}

interface GeckoPool {
  id: string;
  attributes: GeckoAttributes;
}

/** 纯解析函数：GeckoTerminal pool -> 统一 Ticker。 */
export function parseTicker(raw: GeckoPool, now: number): Ticker {
  const price = Number(raw.attributes.price_usd);
  if (!Number.isFinite(price)) throw new InvalidResponse(SOURCE);
  const attrs = raw.attributes;
  return tickerSchema.parse({
    symbol: normalizeSymbol(`${attrs.base_token_symbol}/${attrs.quote_token_symbol}`),
    source: SOURCE,
    timestamp: now,
    open: null,
    high: null,
    low: null,
    close: price,
    last: price,
    volume: attrs.volume_usd?.h24 != null ? Number(attrs.volume_usd.h24) : null,
    quoteVolume: attrs.reserves_usd != null ? Number(attrs.reserves_usd) : null,
    bid: null,
    ask: null,
    quality: assessQuality(now, now),
    raw: null,
  });
}

function httpOptions(req: ProviderRequest) {
  return {
    source: SOURCE,
    timeoutMs: req.timeoutMs,
    maxAttempts: 3,
    backoffBaseMs: 500,
    now: req.now,
  };
}

export const geckoterminalProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const token = req.symbol.trim();
    // 支持 pool 地址或 token 地址；token 地址走 /tokens/{addr}/pools。
    const path = /^0x[a-fA-F0-9]{20,64}$/.test(token)
      ? `tokens/${encodeURIComponent(token)}/pools`
      : `search?q=${encodeURIComponent(token)}`;
    const env = await fetchJson<{ data?: GeckoPool[] }>(
      `${BASE}/${path}`,
      req.fetch,
      httpOptions(req),
    );
    const pool = env?.data?.find((p) => Number.isFinite(Number(p.attributes.price_usd)));
    if (!pool) throw new InvalidResponse(SOURCE);
    return { ...parseTicker(pool, req.now()), raw: sanitizeRaw(pool) };
  },

  async fetchOHLCV(_req: OHLCVRequest): Promise<OHLCV[]> {
    return unsupported(geckoterminalProvider, "fetchOHLCV");
  },
  async fetchOrderBook(_req: OrderBookRequest): Promise<OrderBook> {
    return unsupported(geckoterminalProvider, "fetchOrderBook");
  },
  async fetchTrades(_req: TradesRequest): Promise<Trade[]> {
    return unsupported(geckoterminalProvider, "fetchTrades");
  },
};

export type GeckoterminalProvider = typeof geckoterminalProvider;
