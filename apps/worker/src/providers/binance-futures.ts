import { normalizeInstrumentSymbol, type Ticker } from "@memelab/contracts";
import { InvalidResponse, NoLastTrade, SymbolNotFound } from "./errors";
import { fetchJson } from "./http";
import {
  buildTicker,
  decimal,
  multiAssetHttpOptions,
  positiveDecimal,
} from "./multi-asset-helpers";
import { sanitizeRaw } from "./sanitize";
import {
  type OHLCVRequest,
  type OrderBookRequest,
  type Provider,
  type TickerRequest,
  type TradesRequest,
  unsupported,
} from "./types";

const BASE = "https://fapi.binance.com/fapi/v1";
const SOURCE = "binance_futures" as const;
const ASSET_CLASS = "crypto_perp" as const;

const describe = {
  id: SOURCE,
  displayName: "Binance Futures (USDT-M)",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 600,
} as const;

interface BinanceFuturesTicker {
  symbol: string;
  openPrice: string;
  highPrice: string;
  lowPrice: string;
  lastPrice: string;
  volume: string;
  quoteVolume: string;
  closeTime: number;
}

export function parseTicker(raw: BinanceFuturesTicker, now: number): Ticker {
  return buildTicker({
    symbol: normalizeInstrumentSymbol(raw.symbol, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: Number(raw.closeTime),
    now,
    last: positiveDecimal(raw.lastPrice),
    open: positiveDecimal(raw.openPrice),
    high: positiveDecimal(raw.highPrice),
    low: positiveDecimal(raw.lowPrice),
    close: positiveDecimal(raw.lastPrice),
    volume: decimal(raw.volume),
    quoteVolume: decimal(raw.quoteVolume),
  });
}

export const binanceFuturesProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS).replace("/", "");
    const raw = await fetchJson<BinanceFuturesTicker | { code: number; msg: string }>(
      `${BASE}/ticker/24hr?symbol=${encodeURIComponent(symbol)}`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
    );
    if (raw && "code" in raw && raw.code === -1121) throw new SymbolNotFound(SOURCE);
    if (!raw || !("lastPrice" in raw)) throw new InvalidResponse(SOURCE);
    const ticker = parseTicker(raw, req.now());
    if (ticker.quality === "invalid") throw new NoLastTrade(SOURCE);
    return { ...ticker, raw: sanitizeRaw(raw) };
  },

  async fetchOHLCV(_req: OHLCVRequest) {
    return unsupported(this, "fetchOHLCV");
  },
  async fetchOrderBook(_req: OrderBookRequest) {
    return unsupported(this, "fetchOrderBook");
  },
  async fetchTrades(_req: TradesRequest) {
    return unsupported(this, "fetchTrades");
  },
};
