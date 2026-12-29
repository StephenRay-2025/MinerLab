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

const BASE = "https://api.dexscreener.com/latest/dex";
const SOURCE = "dex_screener" as const;

const describe = {
  id: SOURCE,
  displayName: "DEX Screener",
  assetClass: "crypto_spot",
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 90,
} as const;

interface DexPair {
  baseToken: { symbol: string; address: string };
  quoteToken: { symbol: string };
  priceUsd: string;
  priceChange?: { h24?: number };
  volume: { h24?: number };
  liquidity?: { usd?: number };
  pairAddress: string;
  priceNative: string;
}

/** 纯解析函数：DEX Screener pair -> 统一 Ticker（价格 USD 归一化为 last）。 */
export function parseTicker(raw: DexPair, now: number): Ticker {
  const price = Number(raw.priceUsd);
  if (!Number.isFinite(price)) throw new InvalidResponse(SOURCE);
  return tickerSchema.parse({
    symbol: normalizeSymbol(`${raw.baseToken.symbol}/${raw.quoteToken.symbol}`),
    source: SOURCE,
    timestamp: now,
    open: null,
    high: null,
    low: null,
    close: price,
    last: price,
    volume: raw.volume?.h24 ?? null,
    quoteVolume: raw.liquidity?.usd ?? null,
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

export const dexScreenerProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    // 支持传入代币地址（0x...）或 symbol；地址走 tokens 端点，symbol 走 search。
    const token = req.symbol.trim();
    const path = /^0x[a-fA-F0-9]{20,64}$/.test(token)
      ? `tokens/${encodeURIComponent(token)}`
      : `search?q=${encodeURIComponent(token)}`;
    const env = await fetchJson<{ pairs?: DexPair[] }>(
      `${BASE}/${path}`,
      req.fetch,
      httpOptions(req),
    );
    const pair = env?.pairs?.find((p) => Number.isFinite(Number(p.priceUsd)));
    if (!pair) throw new InvalidResponse(SOURCE);
    return { ...parseTicker(pair, req.now()), raw: sanitizeRaw(pair) };
  },

  async fetchOHLCV(_req: OHLCVRequest): Promise<OHLCV[]> {
    return unsupported(dexScreenerProvider, "fetchOHLCV");
  },
  async fetchOrderBook(_req: OrderBookRequest): Promise<OrderBook> {
    return unsupported(dexScreenerProvider, "fetchOrderBook");
  },
  async fetchTrades(_req: TradesRequest): Promise<Trade[]> {
    return unsupported(dexScreenerProvider, "fetchTrades");
  },
};

export type DexScreenerProvider = typeof dexScreenerProvider;
