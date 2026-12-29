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

const BASE = "https://www.deribit.com/api/v2/public/ticker";
const SOURCE = "deribit" as const;
const ASSET_CLASS = "derivative" as const;

const describe = {
  id: SOURCE,
  displayName: "Deribit Options",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 120,
} as const;

interface DeribitTicker {
  timestamp: number;
  state: string;
  instrument_name: string;
  last_price: number | null;
  mark_price: number | null;
  best_bid_price: number | null;
  best_ask_price: number | null;
  index_price: number | null;
  underlying_price: number | null;
  open_interest: number | null;
  stats?: { high: number | null; low: number | null; volume: number | null };
}

interface DeribitResponse {
  jsonrpc: string;
  result?: DeribitTicker | null;
  error?: { code: number; message: string } | null;
}

/** 纯解析函数：last_price 为空时不以 mark_price 冒充成交价。 */
export function parseTicker(payload: DeribitResponse, now: number): Ticker {
  const raw = payload.result;
  if (!raw || !raw.instrument_name) throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeInstrumentSymbol(raw.instrument_name, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: Number(raw.timestamp),
    now,
    last: positiveDecimal(raw.last_price),
    high: positiveDecimal(raw.stats?.high),
    low: positiveDecimal(raw.stats?.low),
    close: positiveDecimal(raw.last_price),
    volume: decimal(raw.stats?.volume),
    bid: positiveDecimal(raw.best_bid_price),
    ask: positiveDecimal(raw.best_ask_price),
    markPrice: positiveDecimal(raw.mark_price),
    openInterest: decimal(raw.open_interest),
  });
}

export const deribitProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS);
    const raw = await fetchJson<DeribitResponse>(
      `${BASE}?instrument_name=${encodeURIComponent(symbol)}`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
    );
    if (raw.error) {
      if (raw.error.code === -32602) throw new SymbolNotFound(SOURCE);
      throw new InvalidResponse(SOURCE);
    }
    if (raw.result && positiveDecimal(raw.result.last_price) == null) {
      throw new NoLastTrade(SOURCE);
    }
    const ticker = parseTicker(raw, req.now());
    if (ticker.quality === "invalid") throw new InvalidResponse(SOURCE);
    return { ...ticker, raw: sanitizeRaw(raw.result) };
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
