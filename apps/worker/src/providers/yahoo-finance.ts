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

const BASE = "https://query2.finance.yahoo.com/v8/finance/chart";
const SOURCE = "yahoo_finance" as const;
const ASSET_CLASS = "equity" as const;
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";

const describe = {
  id: SOURCE,
  displayName: "Yahoo Finance",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 120,
} as const;

interface YahooChartResponse {
  chart: {
    result: Array<{
      meta: {
        symbol: string;
        instrumentType: string;
        regularMarketPrice: number;
        regularMarketTime: number;
        regularMarketDayHigh?: number;
        regularMarketDayLow?: number;
        chartPreviousClose?: number;
        regularMarketVolume?: number;
        currency: string;
      };
    }> | null;
    error: { code: string; description: string } | null;
  };
}

/** 纯解析函数：regularMarketTime 为秒级，统一转换为毫秒。 */
export function parseTicker(payload: YahooChartResponse, now: number): Ticker {
  const meta = payload.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== "number") throw new InvalidResponse(SOURCE);
  if (meta.instrumentType && meta.instrumentType !== "EQUITY") throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeInstrumentSymbol(meta.symbol, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: Number(meta.regularMarketTime) * 1000,
    now,
    last: meta.regularMarketPrice,
    high: positiveDecimal(meta.regularMarketDayHigh),
    low: positiveDecimal(meta.regularMarketDayLow),
    open: positiveDecimal(meta.chartPreviousClose),
    close: positiveDecimal(meta.regularMarketPrice),
    volume: decimal(meta.regularMarketVolume),
  });
}

export const yahooFinanceProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS);
    const raw = await fetchJson<YahooChartResponse>(
      `${BASE}/${encodeURIComponent(symbol)}?interval=1d&range=5d`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
      { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } },
    );
    if (raw.chart?.error?.code === "NotFound") throw new SymbolNotFound(SOURCE);
    const ticker = parseTicker(raw, req.now());
    if (ticker.quality === "invalid") throw new InvalidResponse(SOURCE);
    return { ...ticker, raw: sanitizeRaw(raw.chart.result?.[0]?.meta) };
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
