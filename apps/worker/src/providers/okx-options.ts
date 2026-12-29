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

const BASE = "https://www.okx.com/api/v5/market/ticker";
const SOURCE = "okx_options" as const;
const ASSET_CLASS = "derivative" as const;

const describe = {
  id: SOURCE,
  displayName: "OKX Options",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 120,
} as const;

interface OkxOptionTicker {
  instType: string;
  instId: string;
  last: string;
  askPx: string;
  bidPx: string;
  open24h: string;
  high24h: string;
  low24h: string;
  vol24h: string;
  ts: string;
}

interface OkxResponse {
  code: string;
  msg: string;
  data: OkxOptionTicker[] | null;
}

export function parseTicker(payload: OkxResponse, now: number): Ticker {
  const raw = payload.data?.[0];
  if (!raw || !raw.instId || raw.instType !== "OPTION") throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeInstrumentSymbol(raw.instId, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: Number(raw.ts),
    now,
    last: positiveDecimal(raw.last),
    open: positiveDecimal(raw.open24h),
    high: positiveDecimal(raw.high24h),
    low: positiveDecimal(raw.low24h),
    close: positiveDecimal(raw.last),
    volume: decimal(raw.vol24h),
    bid: positiveDecimal(raw.bidPx),
    ask: positiveDecimal(raw.askPx),
  });
}

export const okxOptionsProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS);
    const raw = await fetchJson<OkxResponse>(
      `${BASE}?instId=${encodeURIComponent(symbol)}`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
    );
    if (!raw.data || raw.data.length === 0) throw new SymbolNotFound(SOURCE);
    if (positiveDecimal(raw.data[0].last) == null) throw new NoLastTrade(SOURCE);
    const ticker = parseTicker(raw, req.now());
    if (ticker.quality === "invalid") throw new InvalidResponse(SOURCE);
    return { ...ticker, raw: sanitizeRaw(raw.data[0]) };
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
