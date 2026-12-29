import type { AssetClass, SourceId } from "@memelab/contracts";
import { binanceProvider } from "./binance";
import { binanceFuturesProvider } from "./binance-futures";
import { bitgetProvider } from "./bitget";
import { bitgetFuturesProvider } from "./bitget-futures";
import { cnbcQuoteProvider } from "./cnbc-quote";
import { deribitProvider } from "./deribit";
import { dexScreenerProvider } from "./dex-screener";
import { gateioProvider } from "./gateio";
import { geckoterminalProvider } from "./geckoterminal";
import { mexcProvider } from "./mexc";
import { okxOptionsProvider } from "./okx-options";
import { okxSwapProvider } from "./okx-swap";
import { safetradeProvider } from "./safetrade";
import { solanaRpcProvider } from "./solana-rpc";
import { twelveDataProvider } from "./twelve-data";
import type { Provider } from "./types";
import { yahooFinanceProvider } from "./yahoo-finance";

/** 全部只读 Provider 注册表（ADR-0001 + ADR-0011，16 个源 / 4 类资产）。 */
export const providers: Record<SourceId, Provider> = {
  binance: binanceProvider,
  bitget: bitgetProvider,
  dex_screener: dexScreenerProvider,
  geckoterminal: geckoterminalProvider,
  solana_rpc: solanaRpcProvider,
  binance_futures: binanceFuturesProvider,
  bitget_futures: bitgetFuturesProvider,
  yahoo_finance: yahooFinanceProvider,
  cnbc_quote: cnbcQuoteProvider,
  twelve_data: twelveDataProvider,
  deribit: deribitProvider,
  okx_options: okxOptionsProvider,
  okx_swap: okxSwapProvider,
  gateio: gateioProvider,
  mexc: mexcProvider,
  safetrade: safetradeProvider,
};

export function getProvider(id: SourceId): Provider {
  return providers[id];
}

/** 按资产类别筛选只读 Provider，供多资产采集、契约校验与 Dashboard 使用。 */
export function providersByAssetClass(assetClass: AssetClass): Provider[] {
  return Object.values(providers).filter((p) => p.describe.assetClass === assetClass);
}

export * from "./errors";
export * from "./types";
export * from "./http";
export * from "./rate-limiter";
export * from "./sanitize";
export * from "./multi-asset-helpers";
export { binanceProvider } from "./binance";
export { binanceFuturesProvider } from "./binance-futures";
export { bitgetProvider } from "./bitget";
export { bitgetFuturesProvider } from "./bitget-futures";
export { cnbcQuoteProvider } from "./cnbc-quote";
export { deribitProvider } from "./deribit";
export { dexScreenerProvider } from "./dex-screener";
export { gateioProvider } from "./gateio";
export { geckoterminalProvider } from "./geckoterminal";
export { mexcProvider } from "./mexc";
export { okxOptionsProvider } from "./okx-options";
export { okxSwapProvider } from "./okx-swap";
export { safetradeProvider } from "./safetrade";
export { solanaRpcProvider } from "./solana-rpc";
export { twelveDataProvider } from "./twelve-data";
export { yahooFinanceProvider } from "./yahoo-finance";
