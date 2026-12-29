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

const BASE = "https://api.bitget.com/api/v2/mix/market/ticker";
const SOURCE = "bitget_futures" as const;
const ASSET_CLASS = "crypto_perp" as const;

const describe = {
  id: SOURCE,
  displayName: "Bitget Futures (USDT-M)",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 600,
} as const;

interface BitgetFuturesTicker {
  symbol: string;
  lastPr: string;
  open24h: string;
  high24h: string;
  low24h: string;
  baseVolume: string;
  quoteVolume: string;
  bidPr: string;
  askPr: string;
  ts: string;
  markPrice: string;
  fundingRate: string;
  holdingAmount: string;
}

interface BitgetFuturesResponse {
  code: string;
  msg: string;
  data: BitgetFuturesTicker[] | null;
}

/** 纯解析函数：取 data[0]，映射永续合约统一 Ticker。 */
export function parseTicker(payload: BitgetFuturesResponse, now: number): Ticker {
  const raw = payload.data?.[0];
  if (!raw || !raw.symbol) throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeInstrumentSymbol(raw.symbol, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: Number(raw.ts),
    now,
    last: positiveDecimal(raw.lastPr),
    open: positiveDecimal(raw.open24h),
    high: positiveDecimal(raw.high24h),
    low: positiveDecimal(raw.low24h),
    close: positiveDecimal(raw.lastPr),
    volume: decimal(raw.baseVolume),
    quoteVolume: decimal(raw.quoteVolume),
    bid: positiveDecimal(raw.bidPr),
    ask: positiveDecimal(raw.askPr),
    markPrice: positiveDecimal(raw.markPrice),
    fundingRate: decimal(raw.fundingRate),
    openInterest: decimal(raw.holdingAmount),
  });
}

export const bitgetFuturesProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS).replace("/", "");
    const raw = await fetchJson<BitgetFuturesResponse>(
      `${BASE}?symbol=${encodeURIComponent(symbol)}&productType=USDT-FUTURES`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
    );
    if (!raw || raw.code !== "00000") throw new SymbolNotFound(SOURCE);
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
