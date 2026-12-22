import type {
  OHLCV,
  OrderBook,
  ProviderDescribe,
  SourceId,
  Ticker,
  Trade,
} from "@memelab/contracts";
import { NotSupported } from "./errors";

/** Provider 方法参数。fetch 由外部注入，便于测试时替换，不依赖全局网络。 */
export interface FetchLike {
  (input: string | URL | Request, init?: RequestInit): Promise<Response>;
}

export interface ProviderRequest {
  fetch: FetchLike;
  now: () => number;
  timeoutMs: number;
  /** 当前累计 cost / 限流判断由 RateLimiter 在调用前完成，Provider 只记录 describe。 */
}

export interface TickerRequest extends ProviderRequest {
  symbol: string;
}

export interface OHLCVRequest extends ProviderRequest {
  symbol: string;
  timeframe: string;
  limit: number;
}

export interface OrderBookRequest extends ProviderRequest {
  symbol: string;
  limit: number;
}

export interface TradesRequest extends ProviderRequest {
  symbol: string;
  limit: number;
}

/**
 * 只读 Provider 接口（v0.2.0 / ADR-0001）。
 * 每个 Provider 声明能力；未实现的方法抛 NotSupported，由上层跳过。
 */
export interface Provider {
  readonly describe: ProviderDescribe;
  fetchTicker(req: TickerRequest): Promise<Ticker>;
  fetchOHLCV(req: OHLCVRequest): Promise<OHLCV[]>;
  fetchOrderBook(req: OrderBookRequest): Promise<OrderBook>;
  fetchTrades(req: TradesRequest): Promise<Trade[]>;
}

export function sourceOf(provider: Provider): SourceId {
  return provider.describe.id;
}

/** 能力不支持时的统一抛错，供各 Provider 复用。 */
export function unsupported(provider: Provider, method: string): never {
  throw new NotSupported(provider.describe.id, method);
}

/** 构造一个最小 request，便于测试与 Cron 复用。 */
export function makeProviderRequest(
  fetchImpl: FetchLike,
  overrides: Partial<ProviderRequest> = {},
): ProviderRequest {
  return {
    fetch: fetchImpl,
    now: () => Date.now(),
    timeoutMs: 10_000,
    ...overrides,
  };
}
