import type { DiscoveryCandidate } from "@memelab/contracts";
import { fetchJson, type FetchLike } from "../providers";

/** CEX USDT 现货交易对发现（D001）。只保留现货、非杠杆、非锚定币。 */

interface BinanceExchangeInfo {
  symbols: Array<{
    symbol: string;
    baseAsset: string;
    quoteAsset: string;
    status: string;
    isSpotTradingAllowed: boolean;
    isMarginTradingAllowed: boolean;
    permissionSets?: string[];
  }>;
}

interface BitgetSymbol {
  symbol: string;
  baseCoin: string;
  quoteCoin: string;
  status: string;
  symbolType: string;
}

/** 明确排除的锚定/杠杆/包装产品前缀，避免把衍生品当现货候选。 */
const EXCLUDED_BASES = new Set(["UP", "DOWN", "BULL", "BEAR", "BTCDOWN", "BTCUP"]);

export interface CexDiscoveryOptions {
  fetch: FetchLike;
  now: () => number;
  timeoutMs?: number;
}

/** 纯过滤函数：base/quote 是否为可接受的 USDT 现货候选。 */
export function isEligibleSpot(base: string, quote: string): boolean {
  const b = base.toUpperCase();
  const q = quote.toUpperCase();
  if (q !== "USDT") return false;
  if (EXCLUDED_BASES.has(b)) return false;
  if (b.startsWith("UP") || b.startsWith("DOWN")) return false;
  if (b.includes("LEVERAGED") || b.includes("BEAR") || b.includes("BULL")) return false;
  return true;
}

export function parseBinanceExchangeInfo(info: BinanceExchangeInfo): DiscoveryCandidate[] {
  return info.symbols
    .filter(
      (s) =>
        s.status === "TRADING" &&
        s.isSpotTradingAllowed &&
        isEligibleSpot(s.baseAsset, s.quoteAsset),
    )
    .map((s) => ({
      scope: "cex" as const,
      symbol: s.baseAsset.toUpperCase(),
      name: null,
      mint: null,
      decimals: null,
      pool: {
        address: s.symbol,
        dex: "binance",
        program_id: null,
        quote_symbol: "USDT",
        liquidity_usd: null,
      },
      source: "binance",
    }));
}

export function parseBitgetSymbols(data: BitgetSymbol[]): DiscoveryCandidate[] {
  return data
    .filter(
      (s) =>
        s.status === "live" && s.symbolType === "spot" && isEligibleSpot(s.baseCoin, s.quoteCoin),
    )
    .map((s) => ({
      scope: "cex" as const,
      symbol: s.baseCoin.toUpperCase(),
      name: null,
      mint: null,
      decimals: null,
      pool: {
        address: s.symbol,
        dex: "bitget",
        program_id: null,
        quote_symbol: "USDT",
        liquidity_usd: null,
      },
      source: "bitget",
    }));
}

export async function discoverCexPairs(
  options: CexDiscoveryOptions,
): Promise<DiscoveryCandidate[]> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const http = {
    source: "binance",
    timeoutMs,
    maxAttempts: 3,
    backoffBaseMs: 200,
    now: options.now,
  };

  const info = await fetchJson<BinanceExchangeInfo>(
    "https://api.binance.com/api/v3/exchangeInfo",
    options.fetch,
    http,
  );
  const binance = parseBinanceExchangeInfo(info);

  let bitget: DiscoveryCandidate[] = [];
  try {
    const env = await fetchJson<{ data: BitgetSymbol[] }>(
      "https://api.bitget.com/api/v2/spot/public/symbols",
      options.fetch,
      { ...http, source: "bitget" },
    );
    bitget = parseBitgetSymbols(env.data ?? []);
  } catch {
    // 单源失败不影响另一源；由采集层记录，不在此抛出。
  }

  return [...binance, ...bitget];
}
