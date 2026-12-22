import type { SourceId } from "@memelab/contracts";
import { binanceProvider } from "./binance";
import { bitgetProvider } from "./bitget";
import { dexScreenerProvider } from "./dex-screener";
import { geckoterminalProvider } from "./geckoterminal";
import { solanaRpcProvider } from "./solana-rpc";
import type { Provider } from "./types";

/** 全部只读 Provider 注册表（v0.2.0，5 个源）。 */
export const providers: Record<SourceId, Provider> = {
  binance: binanceProvider,
  bitget: bitgetProvider,
  dex_screener: dexScreenerProvider,
  geckoterminal: geckoterminalProvider,
  solana_rpc: solanaRpcProvider,
};

export function getProvider(id: SourceId): Provider {
  return providers[id];
}

export * from "./errors";
export * from "./types";
export * from "./http";
export * from "./rate-limiter";
export * from "./sanitize";
export { binanceProvider } from "./binance";
export { bitgetProvider } from "./bitget";
export { dexScreenerProvider } from "./dex-screener";
export { geckoterminalProvider } from "./geckoterminal";
export { solanaRpcProvider } from "./solana-rpc";
