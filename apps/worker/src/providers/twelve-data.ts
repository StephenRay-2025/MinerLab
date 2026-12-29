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

const BASE = "https://api.twelvedata.com/quote";
const SOURCE = "twelve_data" as const;
const ASSET_CLASS = "equity" as const;
/** 公开 demo 额度，无账户密钥、无付费依赖；仅用于只读公共行情。 */
const DEMO_KEY = "demo";

const describe = {
  id: SOURCE,
  displayName: "Twelve Data (public demo)",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 60,
} as const;

interface TwelveDataQuote {
  symbol: string;
  exchange: string;
  currency: string;
  datetime: string;
  timestamp: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  status?: string;
  message?: string;
}

export function parseTicker(raw: TwelveDataQuote, now: number): Ticker {
  if (raw?.status === "error") {
    throw new InvalidResponse(SOURCE, `upstream: ${String(raw.message ?? "error").slice(0, 80)}`);
  }
  if (!raw || !raw.symbol) throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeInstrumentSymbol(raw.symbol, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: Number(raw.timestamp) * 1000,
    now,
    last: positiveDecimal(raw.close),
    open: positiveDecimal(raw.open),
    high: positiveDecimal(raw.high),
    low: positiveDecimal(raw.low),
    close: positiveDecimal(raw.close),
    volume: decimal(raw.volume),
  });
}

export const twelveDataProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS);
    const raw = await fetchJson<TwelveDataQuote>(
      `${BASE}?symbol=${encodeURIComponent(symbol)}&apikey=${DEMO_KEY}`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
    );
    if (raw.status === "error" && /not found|unknown symbol/i.test(raw.message ?? "")) {
      throw new SymbolNotFound(SOURCE);
    }
    const ticker = parseTicker(raw, req.now());
    if (ticker.quality === "invalid") throw new InvalidResponse(SOURCE);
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
