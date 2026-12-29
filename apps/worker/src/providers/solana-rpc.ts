import {
  assessQuality,
  normalizeSymbol,
  tickerSchema,
  type OHLCV,
  type OrderBook,
  type Ticker,
  type Trade,
} from "@memelab/contracts";
import { InvalidResponse } from "./errors";
import { fetchJson } from "./http";
import { sanitizeRaw } from "./sanitize";
import {
  type OHLCVRequest,
  type OrderBookRequest,
  type Provider,
  type ProviderRequest,
  type TickerRequest,
  type TradesRequest,
  unsupported,
} from "./types";

const RPC_URL = "https://api.mainnet-beta.solana.com";
const SOURCE = "solana_rpc" as const;

const describe = {
  id: SOURCE,
  displayName: "Solana RPC",
  assetClass: "crypto_spot",
  capabilities: { ticker: true, ohlcv: false, orderBook: false, trades: false },
  cost: { ticker: 1, ohlcv: 0, orderBook: 0, trades: 0 },
  costBudgetPerMinute: 40,
} as const;

interface RpcResponse<T> {
  jsonrpc: string;
  id?: number;
  result?: T;
  error?: { code: number; message: string };
}

interface TokenAmount {
  amount: string;
  decimals: number;
  uiAmount: number | null;
}

/** 纯解析函数：getTokenSupply 结果 -> Ticker（last 用 UI 供应量占位，仅用于连通性验证）。 */
export function parseTicker(
  raw: RpcResponse<{ value: TokenAmount }>,
  symbol: string,
  now: number,
): Ticker {
  const value = raw?.result?.value;
  if (!value || !Number.isFinite(Number(value.amount))) throw new InvalidResponse(SOURCE);
  const supply =
    value.uiAmount != null ? value.uiAmount : Number(value.amount) / 10 ** value.decimals;
  return tickerSchema.parse({
    symbol: normalizeSymbol(symbol),
    source: SOURCE,
    timestamp: now,
    open: null,
    high: null,
    low: null,
    close: supply,
    last: supply,
    volume: null,
    quoteVolume: null,
    bid: null,
    ask: null,
    quality: assessQuality(now, now),
    raw: null,
  });
}

function httpOptions(req: ProviderRequest) {
  return {
    source: SOURCE,
    timeoutMs: req.timeoutMs,
    maxAttempts: 3,
    backoffBaseMs: 300,
    now: req.now,
  };
}

function rpcInit(method: string, params: unknown[]): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  };
}

export const solanaRpcProvider: Provider = {
  describe,

  async fetchTicker(req: TickerRequest): Promise<Ticker> {
    // v0.2.0 仅做基础连通性与 supply 查询，不计算价格。
    // symbol 约定为 mint 地址；非地址时查询程序 supply 意义有限，故要求传入 mint。
    const mint = req.symbol.trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) throw new InvalidResponse(SOURCE);
    const raw = await fetchJson<RpcResponse<{ value: TokenAmount }>>(
      RPC_URL,
      req.fetch,
      httpOptions(req),
      rpcInit("getTokenSupply", [mint, { commitment: "finalized" }]),
    );
    if (raw?.error) throw new InvalidResponse(SOURCE);
    return { ...parseTicker(raw, mint, req.now()), raw: sanitizeRaw(raw) };
  },

  async fetchOHLCV(_req: OHLCVRequest): Promise<OHLCV[]> {
    return unsupported(solanaRpcProvider, "fetchOHLCV");
  },
  async fetchOrderBook(_req: OrderBookRequest): Promise<OrderBook> {
    return unsupported(solanaRpcProvider, "fetchOrderBook");
  },
  async fetchTrades(_req: TradesRequest): Promise<Trade[]> {
    return unsupported(solanaRpcProvider, "fetchTrades");
  },
};

export type SolanaRpcProvider = typeof solanaRpcProvider;
