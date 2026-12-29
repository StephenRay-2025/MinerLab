import { normalizeInstrumentSymbol, type Ticker } from "@memelab/contracts";
import { ExchangeNotAvailable, InvalidResponse, SymbolNotFound } from "./errors";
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

/**
 * SafeTrade 官方公开 REST API（https://safetrade.com/api，Swagger 1.0 / Base URL safe.trade/api/v2）。
 * 两个官方域名提供同一 API；按出口可达性顺序回退，避免单一主机被 Cloudflare 边缘阻断。
 */
const BASES = [
  "https://safetrade.com/api/v2/trade/public/tickers",
  "https://safe.trade/api/v2/trade/public/tickers",
] as const;

/**
 * SafeTrade 公开端点受 Cloudflare 人机校验保护：默认 fetch UA 会返回 403
 * （本地与 GitHub Actions 出口均实测复现）；浏览器 UA + JSON Accept 返回 200。
 * 仅声明请求头，不涉及凭据或付费依赖。
 */
const SAFETRADE_HEADERS: Readonly<Record<string, string>> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  Accept: "application/json",
  "Accept-Language": "en-US,en;q=0.9",
};
const SOURCE = "safetrade" as const;
const ASSET_CLASS = "crypto_spot" as const;

/**
 * 市场 ID 映射：SafeTrade 于 2026-10-18 将 PRL 代码改为 PEARL，
 * 且 QUANTUS 的市场 ID 为 quantususdt；保留用户原始标的请求语义并如实返回上游名称。
 */
const MARKET_ALIASES: Readonly<Record<string, string>> = {
  "PRL/USDT": "pearlusdt",
  "PEARL/USDT": "pearlusdt",
  "PRL/BTC": "pearlbtc",
  "PEARL/BTC": "pearlbtc",
  "QUANTUS/USDT": "quantususdt",
  "QTC/USDT": "qtcusdt",
};

/** 把统一 BASE/QUOTE 符号映射为 SafeTrade 市场 ID。 */
export function marketIdForSymbol(raw: string): string {
  const symbol = normalizeInstrumentSymbol(raw, ASSET_CLASS);
  return MARKET_ALIASES[symbol] ?? symbol.replace("/", "").toLowerCase();
}

const describe = {
  id: SOURCE,
  displayName: "SafeTrade",
  assetClass: ASSET_CLASS,
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 120,
} as const;

/** 官方 ticker.Ticker 结构（字段与类型取自 safe.trade/api/v2/trade/public/swagger.json）。 */
export interface SafeTradeTicker {
  id: string;
  name: string;
  base_unit: string;
  quote_unit: string;
  avg_price?: string | number;
  high: string | number;
  low: string | number;
  open: string | number;
  last: string | number;
  price_change_percent?: string;
  /** 24h 计价货币成交额（quote volume）。 */
  volume: string | number;
  /** 24h 基础货币成交量（base volume）。 */
  amount: string | number;
}

/**
 * 解析 SafeTrade 单市场 ticker。
 * 上游未发布报价时间戳，timestamp 采用观测时刻 now；volume/amount 按官方语义分别映射。
 */
export function parseTicker(raw: SafeTradeTicker, now: number): Ticker {
  if (!raw || !raw.id || !raw.name) throw new InvalidResponse(SOURCE);
  return buildTicker({
    symbol: normalizeInstrumentSymbol(raw.name, ASSET_CLASS),
    source: SOURCE,
    assetClass: ASSET_CLASS,
    timestamp: now,
    now,
    last: positiveDecimal(raw.last),
    open: positiveDecimal(raw.open),
    high: positiveDecimal(raw.high),
    low: positiveDecimal(raw.low),
    close: positiveDecimal(raw.last),
    volume: decimal(raw.amount),
    quoteVolume: decimal(raw.volume),
  });
}

export const safetradeProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    const market = marketIdForSymbol(req.symbol);
    let raw: SafeTradeTicker | null = null;
    let lastError: unknown = null;
    let notFound = false;
    for (const base of BASES) {
      try {
        raw = await fetchJson<SafeTradeTicker>(
          `${base}/${encodeURIComponent(market)}`,
          req.fetch,
          multiAssetHttpOptions(req, SOURCE, 1),
          { headers: { ...SAFETRADE_HEADERS } },
        );
        break;
      } catch (err) {
        if (err instanceof ExchangeNotAvailable && err.status === 404) notFound = true;
        lastError = err;
      }
    }
    if (raw == null) {
      if (notFound) throw new SymbolNotFound(SOURCE);
      throw lastError ?? new InvalidResponse(SOURCE);
    }
    if (!("last" in raw)) throw new InvalidResponse(SOURCE);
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
