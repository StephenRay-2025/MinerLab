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
import { InvalidResponse, ProviderError, SymbolNotFound } from "./errors";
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

const BASE = "https://api.bitget.com/api/v2/spot/market";
const SOURCE = "bitget" as const;

const describe = {
  id: SOURCE,
  displayName: "Bitget",
  assetClass: "crypto_spot",
  capabilities: { ticker: true, ohlcv: true, orderBook: true, trades: true },
  cost: { ticker: 1, ohlcv: 2, orderBook: 1, trades: 1 },
  costBudgetPerMinute: 600,
} as const;

interface BitgetEnvelope<T> {
  code: string;
  msg: string;
  data: T;
}
interface BitgetTicker {
  symbol: string;
  lastPr: string;
  open: string;
  high: string;
  low: string;
  baseVolume: string;
  quoteVolume: string;
  bidPr: string;
  askPr: string;
  ts: string;
}
interface BitgetCandle {
  ts: string;
  o: string;
  h: string;
  l: string;
  c: string;
  v: string;
}
interface BitgetOrderBook {
  bids: [string, string][];
  asks: [string, string][];
  ts: string;
}
interface BitgetFill {
  tradeId: string;
  price: string;
  size: string;
  side: string;
  ts: string;
}

const num = (v: string | undefined): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 纯解析函数：Bitget 单条 ticker -> 统一模型。 */
export function parseTicker(raw: BitgetTicker, now: number): Ticker {
  const ts = Number(raw.ts);
  return tickerSchema.parse({
    symbol: normalizeSymbol(raw.symbol),
    source: SOURCE,
    timestamp: ts,
    open: num(raw.open),
    high: num(raw.high),
    low: num(raw.low),
    close: num(raw.lastPr),
    last: num(raw.lastPr) ?? 0,
    volume: num(raw.baseVolume),
    quoteVolume: num(raw.quoteVolume),
    bid: num(raw.bidPr),
    ask: num(raw.askPr),
    quality: assessQuality(ts, now),
    raw: null,
  });
}

function unwrap<T>(env: BitgetEnvelope<T>): T {
  if (!env || env.code !== "00000" || env.data == null) throw new InvalidResponse(SOURCE);
  return env.data;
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

export const bitgetProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    let env: BitgetEnvelope<BitgetTicker[]>;
    try {
      env = await fetchJson<BitgetEnvelope<BitgetTicker[]>>(
        `${BASE}/tickers?symbol=${encodeURIComponent(symbol)}`,
        req.fetch,
        httpOptions(req),
      );
    } catch (err) {
      // Bitget 现货 tickers 对未挂牌交易对（如 PRLBTC、QUANTUSUSDT）返回 HTTP 400 / code 40034。
      // 400 在该端点仅表示symbol参数不存在，归一为稳定错误码 SYMBOL_NOT_FOUND，不伪造行情。
      if (err instanceof ProviderError && err.status === 400) throw new SymbolNotFound(SOURCE);
      throw err;
    }
    if (env && env.code !== "00000") throw new SymbolNotFound(SOURCE);
    const data = unwrap(env);
    if (!Array.isArray(data) || data.length === 0) throw new SymbolNotFound(SOURCE);
    return { ...parseTicker(data[0], req.now()), raw: sanitizeRaw(data[0]) };
  },

  async fetchOHLCV(req: OHLCVRequest): Promise<OHLCV[]> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    const env = await fetchJson<BitgetEnvelope<BitgetCandle[]>>(
      `${BASE}/candles?symbol=${encodeURIComponent(symbol)}&granularity=${encodeURIComponent(req.timeframe)}&limit=${req.limit}`,
      req.fetch,
      httpOptions(req),
    );
    const data = unwrap(env);
    if (!Array.isArray(data)) throw new InvalidResponse(SOURCE);
    return data.map((row) => [
      Number(row.ts),
      Number(row.o),
      Number(row.h),
      Number(row.l),
      Number(row.c),
      Number(row.v),
    ]);
  },

  async fetchOrderBook(req: OrderBookRequest): Promise<OrderBook> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    const env = await fetchJson<BitgetEnvelope<BitgetOrderBook>>(
      `${BASE}/orderbook?symbol=${encodeURIComponent(symbol)}&limit=${req.limit}`,
      req.fetch,
      httpOptions(req),
    );
    const data = unwrap(env);
    if (!Array.isArray(data.bids) || !Array.isArray(data.asks)) throw new InvalidResponse(SOURCE);
    return orderBookSchema.parse({
      symbol: normalizeSymbol(req.symbol),
      source: SOURCE,
      timestamp: Number(data.ts),
      bids: data.bids.map(([p, a]) => [Number(p), Number(a)]),
      asks: data.asks.map(([p, a]) => [Number(p), Number(a)]),
      quality: assessQuality(Number(data.ts), req.now()),
    });
  },

  async fetchTrades(req: TradesRequest): Promise<Trade[]> {
    const symbol = normalizeSymbol(req.symbol).replace("/", "");
    const env = await fetchJson<BitgetEnvelope<BitgetFill[]>>(
      `${BASE}/fills?symbol=${encodeURIComponent(symbol)}&limit=${req.limit}`,
      req.fetch,
      httpOptions(req),
    );
    const data = unwrap(env);
    if (!Array.isArray(data)) throw new InvalidResponse(SOURCE);
    return data.map((t) => ({
      id: t.tradeId,
      symbol: normalizeSymbol(req.symbol),
      source: SOURCE,
      price: Number(t.price),
      amount: Number(t.size),
      side: t.side.toLowerCase() === "sell" ? ("sell" as const) : ("buy" as const),
      timestamp: Number(t.ts),
      quality: assessQuality(Number(t.ts), req.now()),
    }));
  },
};

export type BitgetProvider = typeof bitgetProvider;
