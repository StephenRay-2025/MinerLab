import { z } from "zod";

/**
 * 统一行情数据模型（v0.2.0 / ADR-0001）。
 * 借鉴 CCXT 字段语义但以 Zod 约束，作为 Provider 与下游版本的唯一契约来源。
 */

/** 数据质量状态：fresh（新鲜）/ stale（陈旧）/ invalid（无效，不得进入有效行情）。 */
export const dataQualitySchema = z.enum(["fresh", "stale", "invalid"]);
export type DataQuality = z.infer<typeof dataQualitySchema>;

/**
 * 资产类别（ADR-0011 / AlphaEngine G1）：
 * crypto_spot 虚拟币现货、crypto_perp 永续/合约、equity 股票、derivative 二级衍生品（期权等）。
 */
export const assetClassSchema = z.enum(["crypto_spot", "crypto_perp", "equity", "derivative"]);
export type AssetClass = z.infer<typeof assetClassSchema>;

export const sourceIdSchema = z.enum([
  "binance",
  "bitget",
  "dex_screener",
  "geckoterminal",
  "solana_rpc",
  "binance_futures",
  "bitget_futures",
  "okx_swap",
  "yahoo_finance",
  "cnbc_quote",
  "twelve_data",
  "deribit",
  "okx_options",
  "gateio",
  "mexc",
  "safetrade",
]);
export type SourceId = z.infer<typeof sourceIdSchema>;

/** 每个只读数据源所属的资产类别。 */
export const SOURCE_ASSET_CLASS: Readonly<Record<SourceId, AssetClass>> = {
  binance: "crypto_spot",
  bitget: "crypto_spot",
  dex_screener: "crypto_spot",
  geckoterminal: "crypto_spot",
  solana_rpc: "crypto_spot",
  gateio: "crypto_spot",
  mexc: "crypto_spot",
  safetrade: "crypto_spot",
  binance_futures: "crypto_perp",
  bitget_futures: "crypto_perp",
  okx_swap: "crypto_perp",
  yahoo_finance: "equity",
  cnbc_quote: "equity",
  twelve_data: "equity",
  deribit: "derivative",
  okx_options: "derivative",
};

/** 统一 Ticker。数值为 number，时间戳为毫秒。 */
export const tickerSchema = z.object({
  symbol: z.string(),
  source: sourceIdSchema,
  timestamp: z.number().int(),
  open: z.number().nullable(),
  high: z.number().nullable(),
  low: z.number().nullable(),
  close: z.number().nullable(),
  last: z.number(),
  volume: z.number().nullable(),
  quoteVolume: z.number().nullable(),
  bid: z.number().nullable(),
  ask: z.number().nullable(),
  quality: dataQualitySchema,
  raw: z.string().nullable(),
  /** 资产类别，默认 crypto_spot；旧数据兼容缺省。 */
  assetClass: assetClassSchema.optional(),
  /** 合约/衍生品扩展字段，均为上游真实发布值，缺失不臆造。 */
  markPrice: z.number().nullable().optional(),
  fundingRate: z.number().nullable().optional(),
  openInterest: z.number().nullable().optional(),
  impliedVolatility: z.number().nullable().optional(),
});
export type Ticker = z.infer<typeof tickerSchema>;

/** 金融工具规格：多资产统一元数据，供回测与风控引用。 */
export const instrumentSpecSchema = z.object({
  symbol: z.string().min(1),
  assetClass: assetClassSchema,
  base: z.string().min(1),
  quote: z.string().min(1),
  expiry: z.string().nullable().optional(),
  strike: z.number().nullable().optional(),
  optionType: z.enum(["call", "put"]).nullable().optional(),
  contractMultiplier: z.number().positive().nullable().optional(),
  tickSize: z.number().positive().nullable().optional(),
  settlementCurrency: z.string().nullable().optional(),
  /** 股票/合约/衍生品真实交易接入须先完成辖区合规审查（CHARTER §2 第 4 条）。 */
  requiresComplianceReview: z.boolean(),
});
export type InstrumentSpec = z.infer<typeof instrumentSpecSchema>;

/** OHLCV 单根 K 线：[timestamp, open, high, low, close, volume]。 */
export const ohlcvSchema = z.tuple([
  z.number().int(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
  z.number(),
]);
export type OHLCV = z.infer<typeof ohlcvSchema>;

/** 订单簿档位：[price, amount]。 */
export const orderBookLevelSchema = z.tuple([z.number(), z.number()]);
export type OrderBookLevel = z.infer<typeof orderBookLevelSchema>;

export const orderBookSchema = z.object({
  symbol: z.string(),
  source: sourceIdSchema,
  timestamp: z.number().int(),
  bids: z.array(orderBookLevelSchema),
  asks: z.array(orderBookLevelSchema),
  quality: dataQualitySchema,
});
export type OrderBook = z.infer<typeof orderBookSchema>;

export const tradeSideSchema = z.enum(["buy", "sell"]);
export type TradeSide = z.infer<typeof tradeSideSchema>;

export const tradeSchema = z.object({
  id: z.string(),
  symbol: z.string(),
  source: sourceIdSchema,
  price: z.number(),
  amount: z.number(),
  side: tradeSideSchema,
  timestamp: z.number().int(),
  quality: dataQualitySchema,
});
export type Trade = z.infer<typeof tradeSchema>;

/** Provider 能力声明：该源支持哪些方法、请求 cost 权重、限流阈值。 */
export const providerCapabilitiesSchema = z.object({
  ticker: z.boolean(),
  ohlcv: z.boolean(),
  orderBook: z.boolean(),
  trades: z.boolean(),
});
export type ProviderCapabilities = z.infer<typeof providerCapabilitiesSchema>;

export const providerDescribeSchema = z.object({
  id: sourceIdSchema,
  displayName: z.string(),
  assetClass: assetClassSchema,
  capabilities: providerCapabilitiesSchema,
  /** 各方法的请求 cost 权重，用于限流计数。 */
  cost: z.object({
    ticker: z.number().min(0),
    ohlcv: z.number().min(0),
    orderBook: z.number().min(0),
    trades: z.number().min(0),
  }),
  /** 每分钟最大 cost 预算，0 表示不限（本地/公共源仍需保守）。 */
  costBudgetPerMinute: z.number().min(0),
});
export type ProviderDescribe = z.infer<typeof providerDescribeSchema>;

const QUOTE_CANDIDATES = ["USDT", "USDC", "BUSD", "FDUSD", "TUSD", "USD", "BTC", "ETH", "SOL"];

/**
 * symbol 归一化：统一为 `BASE/QUOTE` 大写格式。
 * 支持交易所常见写法：BTCUSDT、BTC-USDT、BTC_USDT、BTC/USDT、binance:BTCUSDT。
 * 无法识别 quote 时原样大写返回，不臆造。
 */
export function normalizeSymbol(raw: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/^[^:]*:/, "")
    .replace(/[_\s]+/g, "-");
  if (cleaned.includes("/")) {
    const [base, quote] = cleaned.split("/");
    return `${base}/${quote}`;
  }
  const dash = cleaned.lastIndexOf("-");
  if (dash > 0) {
    return `${cleaned.slice(0, dash)}/${cleaned.slice(dash + 1)}`;
  }
  for (const quote of QUOTE_CANDIDATES) {
    if (cleaned.length > quote.length && cleaned.endsWith(quote)) {
      return `${cleaned.slice(0, -quote.length)}/${quote}`;
    }
  }
  return cleaned;
}

/**
 * 按资产类别归一化标的符号：
 * - 虚拟币现货/合约：统一 `BASE/QUOTE`；合约不额外附加后缀，保留交易所原生pair语义。
 * - 股票/期权：仅去空白并大写（Deribit `BTC-30DEC26-48000-C`、OKX `BTC-USD-261230-48000-C`、
 *   Yahoo/CNBC `AAPL` 均不能被 `BASE/QUOTE` 规则误拆）。
 */
export function normalizeInstrumentSymbol(raw: string, assetClass: AssetClass): string {
  if (assetClass === "crypto_spot" || assetClass === "crypto_perp") return normalizeSymbol(raw);
  return raw.trim().toUpperCase();
}

/**
 * 依据数据时间戳判定质量。now 为当前毫秒时间戳。
 * fresh <= freshMs；stale <= staleMs；超过 staleMs 或时间戳非法记为 invalid。
 */
export function assessQuality(
  timestamp: number,
  now: number,
  freshMs = 60_000,
  staleMs = 300_000,
): DataQuality {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "invalid";
  const age = now - timestamp;
  if (age < 0) return "invalid";
  if (age <= freshMs) return "fresh";
  if (age <= staleMs) return "stale";
  return "invalid";
}
