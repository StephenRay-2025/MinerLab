import {
  assessQuality,
  normalizeSymbol,
  orderBookSchema,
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
} from "./types";

const BASE = "https://api.binance.com/api/v3";
const SOURCE = "binance" as const;

const describe = {
  id: SOURCE,
  displayName: "Binance",
  assetClass: "crypto_spot",
  capabilities: { ticker: true, ohlcv: true, orderBook: true, trades: true },
  cost: { ticker: 1, ohlcv: 2, orderBook: 1, trades: 1 },
  costBudgetPerMinute: 600,
} as const;

interface BinanceTicker {
  symbol: string;
  openPrice: string;
  highPrice: string;
  lowPrice: string;
  lastPrice: string;
  volume: string;
  quoteVolume: string;
  bidPrice: string;
  askPrice: string;
  closeTime: number;
}
interface BinanceKline {
  k: [number, string, string, string, string, string];
}
interface BinanceDepth {
  lastUpdateId: number;
  bids: [string, string][];
  asks: [string, string][];
}
interface BinanceTrade {
  id: number;
  price: string;
  qty: string;
  isBuyerMaker: boolean;
  time: number;
}

const num = (v: string | undefined): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 纯解析函数：把 Binance 24hr ticker 映射为统一模型。 */
export function parseTicker(raw: BinanceTicker, now: number): Ticker {
  return tickerSchema.parse({
    symbol: normalizeSymbol(raw.symbol),
    source: SOURCE,
    timestamp: raw.closeTime,
    open: num(raw.openPrice),
    high: num(raw.highPrice),
    low: num(raw.lowPrice),
    close: num(raw.lastPrice),
    last: num(raw.lastPrice) ?? 0,
    volume: num(raw.volume),
    quoteVolume: num(raw.quoteVolume),
    bid: num(raw.bidPrice),
    ask: num(raw.askPrice),
    quality: assessQuality(raw.closeTime, now),
    raw: null,
  });
}

function httpOptions(req: ProviderRequest) {
  return {
    source: SOURCE,
    timeoutMs: req.timeoutMs,
    maxAttempts: 3,
    backoffBaseMs: 200,
    now: req.now,
  };
}

export const binanceProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    const raw = await fetchJson<BinanceTicker>(
      `${BASE}/ticker/24hr?symbol=${encodeURIComponent(symbol)}`,
      req.fetch,
      httpOptions(req),
    );
    if (!raw || typeof raw.lastPrice !== "string") throw new InvalidResponse(SOURCE);
    return { ...parseTicker(raw, req.now()), raw: sanitizeRaw(raw) };
  },

  async fetchOHLCV(req: OHLCVRequest): Promise<OHLCV[]> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    const raw = await fetchJson<BinanceKline[]>(
      `${BASE}/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(req.timeframe)}&limit=${req.limit}`,
      req.fetch,
      httpOptions(req),
    );
    if (!Array.isArray(raw)) throw new InvalidResponse(SOURCE);
    return raw.map((row) => {
      const [t, o, h, l, c, v] = row.k;
      return [Number(t), Number(o), Number(h), Number(l), Number(c), Number(v)] as OHLCV;
    });
  },

  async fetchOrderBook(req: OrderBookRequest): Promise<OrderBook> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    const raw = await fetchJson<BinanceDepth>(
      `${BASE}/depth?symbol=${encodeURIComponent(symbol)}&limit=${req.limit}`,
      req.fetch,
      httpOptions(req),
    );
    if (!raw || !Array.isArray(raw.bids) || !Array.isArray(raw.asks))
      throw new InvalidResponse(SOURCE);
    const now = req.now();
    return orderBookSchema.parse({
      symbol: normalizeSymbol(req.symbol),
      source: SOURCE,
      timestamp: now,
      bids: raw.bids.map(([p, a]) => [Number(p), Number(a)]),
      asks: raw.asks.map(([p, a]) => [Number(p), Number(a)]),
      quality: "fresh",
    });
  },

  async fetchTrades(req: TradesRequest): Promise<Trade[]> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    const raw = await fetchJson<BinanceTrade[]>(
      `${BASE}/trades?symbol=${encodeURIComponent(symbol)}&limit=${req.limit}`,
      req.fetch,
      httpOptions(req),
    );
    if (!Array.isArray(raw)) throw new InvalidResponse(SOURCE);
    return raw.map((t) => ({
      id: String(t.id),
      symbol: normalizeSymbol(req.symbol),
      source: SOURCE,
      price: Number(t.price),
      amount: Number(t.qty),
      side: t.isBuyerMaker ? ("sell" as const) : ("buy" as const),
      timestamp: Number(t.time),
      quality: assessQuality(Number(t.time), req.now()),
    }));
  },
};

export type BinanceProvider = typeof binanceProvider;
