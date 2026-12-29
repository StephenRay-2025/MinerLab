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

const BASE = "https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol";
const SOURCE = "cnbc_quote" as const;
const ASSET_CLASS = "equity" as const;
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36";

const describe = {
  id: SOURCE,
  displayName: "CNBC Quote",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 120,
} as const;

interface CnbcQuote {
  symbol: string;
  exchange: string;
  last: string;
  open: string;
  high: string;
  low: string;
  volume: string;
  last_time: string;
  curmktstatus: string;
}

interface CnbcResponse {
  FormattedQuoteResult?: { FormattedQuote?: CnbcQuote[] | null } | null;
}

/** 解析 CNBC 的日期或带时区时间戳；无法解析返回 null，不伪造当前时间。 */
export function parseQuoteTime(raw: string): number | null {
  const text = raw?.trim();
  if (!text) return null;
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : text;
  const ms = Date.parse(candidate);
  return Number.isFinite(ms) ? ms : null;
}

export function parseTicker(payload: CnbcResponse, now: number): Ticker {
  const quote = payload.FormattedQuoteResult?.FormattedQuote?.[0];
  if (!quote || !quote.symbol || !quote.last) {
    throw new InvalidResponse(
      SOURCE,
      `missing quote fields: ${Object.keys(payload ?? {})
        .slice(0, 6)
        .join(",")}`,
    );
  }
  // 部分区域返回的 last_time 是展示用本地字符串（如 "12/28/26 EST"），不可解析时
  // 以观测时刻作为质量基准（与 Gate.io 处理一致），价格仍为上游真实发布值，绝不臆造。
  const timestamp = parseQuoteTime(quote.last_time) ?? now;
  return buildTicker({
    symbol: normalizeInstrumentSymbol(quote.symbol, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp,
    now,
    last: positiveDecimal(quote.last),
    open: positiveDecimal(quote.open),
    high: positiveDecimal(quote.high),
    low: positiveDecimal(quote.low),
    close: positiveDecimal(quote.last),
    // volume 形如 "19,286,314"，先去千分位。
    volume: decimal(quote.volume?.replace(/,/g, "")),
  });
}

export const cnbcQuoteProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const symbol = normalizeInstrumentSymbol(req.symbol, ASSET_CLASS);
    const url = `${BASE}?symbols=${encodeURIComponent(symbol)}&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1`;
    const raw = await fetchJson<CnbcResponse>(url, req.fetch, multiAssetHttpOptions(req, SOURCE), {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    });
    const quote = raw.FormattedQuoteResult?.FormattedQuote?.[0];
    if (!quote || quote.symbol?.toUpperCase() !== symbol) throw new SymbolNotFound(SOURCE);
    const ticker = parseTicker(raw, req.now());
    if (ticker.quality === "invalid") throw new InvalidResponse(SOURCE);
    return { ...ticker, raw: sanitizeRaw(quote) };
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
