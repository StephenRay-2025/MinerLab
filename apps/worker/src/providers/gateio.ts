import { normalizeInstrumentSymbol, type Ticker } from "@memelab/contracts";
import { InvalidResponse, SymbolNotFound } from "./errors";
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

const BASE = "https://api.gateio.ws/api/v4/spot/tickers";
const SOURCE = "gateio" as const;
const ASSET_CLASS = "crypto_spot" as const;

const describe = {
  id: SOURCE,
  displayName: "Gate.io",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 600,
} as const;

interface GateioTicker {
  currency_pair: string;
  last: string;
  highest_bid: string;
  lowest_ask: string;
  base_volume: string;
  quote_volume: string;
  high_24h: string;
  low_24h: string;
}

/** Gate.io 公共 tickers 不返回服务端时间戳；以请求观测时刻作为质量判定基准。 */
export function parseTicker(raw: GateioTicker, now: number): Ticker {
  if (!raw || !raw.currency_pair) throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeInstrumentSymbol(raw.currency_pair.replace("_", "/"), ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: now,
    now,
    last: positiveDecimal(raw.last),
    high: positiveDecimal(raw.high_24h),
    low: positiveDecimal(raw.low_24h),
    volume: decimal(raw.base_volume),
    quoteVolume: decimal(raw.quote_volume),
    bid: positiveDecimal(raw.highest_bid),
    ask: positiveDecimal(raw.lowest_ask),
  });
}

export const gateioProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS)
      .replace("/", "_")
      .replace("-", "_");
    const raw = await fetchJson<GateioTicker[] | { label: string; message: string }>(
      `${BASE}?currency_pair=${encodeURIComponent(symbol)}`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
    );
    if (Array.isArray(raw) && raw.length === 0) throw new SymbolNotFound(SOURCE);
    if (!Array.isArray(raw)) {
      if (raw?.label?.startsWith("INVALID_")) throw new SymbolNotFound(SOURCE);
      throw new InvalidResponse(SOURCE);
    }
    const ticker = parseTicker(raw[0], req.now());
    if (ticker.quality === "invalid") throw new InvalidResponse(SOURCE);
    return { ...ticker, raw: sanitizeRaw(raw[0]) };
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
