import type { Ticker } from "@memelab/contracts";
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

const BASE = "https://www.okx.com/api/v5/market/ticker";
const SOURCE = "okx_swap" as const;
const ASSET_CLASS = "crypto_perp" as const;

const describe = {
  id: SOURCE,
  displayName: "OKX USDT-M Swap",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 120,
} as const;

interface OkxSwapTicker {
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
  data: OkxSwapTicker[] | null;
}

/** OKX 永续合约原生 instId 用 `-` 分隔，不能直接套 BASE/QUOTE 归一化。 */
export function normalizeOkxSwapSymbol(raw: string): string {
  const cleaned = raw.trim().toUpperCase().replace("/", "-");
  const base = cleaned.endsWith("-SWAP") ? cleaned.slice(0, -5) : cleaned;
  const [underlying, quote] = base.split("-");
  return `${underlying}-${quote ?? "USDT"}-SWAP`;
}

export function parseTicker(payload: OkxResponse, now: number): Ticker {
  const raw = payload.data?.[0];
  if (!raw || !raw.instId || raw.instType !== "SWAP") throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeOkxSwapSymbol(raw.instId),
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

export const okxSwapProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeOkxSwapSymbol(req.symbol);
    const raw = await fetchJson<OkxResponse>(
      `${BASE}?instId=${encodeURIComponent(symbol)}`,
      req.fetch,
      multiAssetHttpOptions(req, SOURCE),
    );
    if (!raw.data || raw.data.length === 0) throw new SymbolNotFound(SOURCE);
    if (positiveDecimal(raw.data[0].last) == null)
      throw new InvalidResponse(SOURCE, "no last price");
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
