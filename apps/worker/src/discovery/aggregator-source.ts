import type { DiscoveryCandidate } from "@memelab/contracts";
import { fetchJson, type FetchLike } from "../providers";

/**
 * 第三方聚合发现路径（D004）：GeckoTerminal / DEX Screener 返回池列表，
 * 解析为 Token + Pool 候选。DEX→programId 映射仅覆盖主流 Solana DEX。
 */

const DEX_PROGRAM_MAP: Record<string, string> = {
  raydium: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
  orca: "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
  "pump.fun": "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P",
  meteora: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
};

export interface AggregatorDiscoveryOptions {
  fetch: FetchLike;
  now: () => number;
  timeoutMs?: number;
  /** 网络：默认 solana。 */
  network?: string;
  /** 页面游标，GeckoTerminal 支持 page 参数。 */
  page?: number;
}

interface GeckoAttributes {
  base_token_symbol: string;
  base_token_address: string;
  quote_token_symbol: string;
  quote_token_address: string;
  dex: string;
  address: string;
  reserves_usd: string | null;
}

interface GeckoPool {
  id: string;
  attributes: GeckoAttributes;
}

function programIdFor(dex: string): string | null {
  const key = dex.toLowerCase();
  return DEX_PROGRAM_MAP[key] ?? null;
}

/** 纯解析：GeckoTerminal 池 -> 候选（base token + pool）。 */
export function parseGeckoPools(pools: GeckoPool[]): DiscoveryCandidate[] {
  const candidates: DiscoveryCandidate[] = [];
  for (const pool of pools) {
    const a = pool.attributes;
    const liquidity = a.reserves_usd != null ? Number(a.reserves_usd) : null;
    candidates.push({
      scope: "solana",
      symbol: a.base_token_symbol,
      name: null,
      mint: a.base_token_address,
      decimals: null,
      pool: {
        address: a.address,
        dex: a.dex,
        program_id: programIdFor(a.dex),
        quote_symbol: a.quote_token_symbol,
        liquidity_usd: liquidity != null && Number.isFinite(liquidity) ? liquidity : null,
      },
      source: "geckoterminal",
    });
  }
  return candidates;
}

/** 纯解析：DEX Screener pairs -> 候选。 */
export function parseDexPairs(
  pairs: Array<{
    baseToken: { symbol: string; address: string };
    quoteToken: { symbol: string };
    pairAddress: string;
    dexId: string;
    liquidity?: { usd?: number };
  }>,
): DiscoveryCandidate[] {
  return pairs.map((p) => ({
    scope: "solana" as const,
    symbol: p.baseToken.symbol,
    name: null,
    mint: p.baseToken.address,
    decimals: null,
    pool: {
      address: p.pairAddress,
      dex: p.dexId,
      program_id: programIdFor(p.dexId),
      quote_symbol: p.quoteToken.symbol,
      liquidity_usd: p.liquidity?.usd ?? null,
    },
    source: "dex_screener",
  }));
}

export async function discoverViaGeckoTerminal(
  options: AggregatorDiscoveryOptions,
): Promise<DiscoveryCandidate[]> {
  const network = options.network ?? "solana";
  const page = options.page ?? 1;
  const env = await fetchJson<{ data?: GeckoPool[] }>(
    `https://api.geckoterminal.com/api/v2/networks/${network}/pools?page=${page}`,
    options.fetch,
    {
      source: "geckoterminal",
      timeoutMs: options.timeoutMs ?? 10_000,
      maxAttempts: 3,
      backoffBaseMs: 500,
      now: options.now,
    },
  );
  return parseGeckoPools(env.data ?? []);
}

export async function discoverViaDexScreener(
  options: AggregatorDiscoveryOptions,
): Promise<DiscoveryCandidate[]> {
  const env = await fetchJson<{
    pairs?: Array<{
      baseToken: { symbol: string; address: string };
      quoteToken: { symbol: string };
      pairAddress: string;
      dexId: string;
      liquidity?: { usd?: number };
    }>;
  }>(
    "https://api.dexscreener.com/token-pairs/v1/solana/So11111111111111111111111111111111111111112",
    options.fetch,
    {
      source: "dex_screener",
      timeoutMs: options.timeoutMs ?? 10_000,
      maxAttempts: 3,
      backoffBaseMs: 500,
      now: options.now,
    },
  );
  return parseDexPairs(env.pairs ?? []);
}
