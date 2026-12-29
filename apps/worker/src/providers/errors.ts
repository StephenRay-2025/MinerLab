/** Provider 错误分类（v0.2.0 / ADR-0001，借鉴 CCXT errorHierarchy）。 */
export type ProviderErrorCode =
  | "NETWORK_ERROR"
  | "RATE_LIMIT_EXCEEDED"
  | "REQUEST_TIMEOUT"
  | "EXCHANGE_NOT_AVAILABLE"
  | "INVALID_RESPONSE"
  | "NOT_SUPPORTED"
  | "SYMBOL_NOT_FOUND"
  | "NO_LAST_TRADE";

export class ProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    message: string,
    public readonly source: string,
    public readonly retryable: boolean,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export class NetworkError extends ProviderError {
  constructor(source: string, message = "Network request failed") {
    super("NETWORK_ERROR", message, source, true);
    this.name = "NetworkError";
  }
}

export class RateLimitExceeded extends ProviderError {
  constructor(source: string, message = "Rate limit exceeded") {
    super("RATE_LIMIT_EXCEEDED", message, source, false);
    this.name = "RateLimitExceeded";
  }
}

export class RequestTimeout extends ProviderError {
  constructor(source: string, timeoutMs: number) {
    super("REQUEST_TIMEOUT", `Request timed out after ${timeoutMs}ms`, source, true);
    this.name = "RequestTimeout";
  }
}

export class ExchangeNotAvailable extends ProviderError {
  constructor(source: string, status: number) {
    super("EXCHANGE_NOT_AVAILABLE", `Upstream returned ${status}`, source, true, status);
    this.name = "ExchangeNotAvailable";
  }
}

export class InvalidResponse extends ProviderError {
  constructor(source: string, message = "Invalid or unparseable response") {
    super("INVALID_RESPONSE", message, source, false);
    this.name = "InvalidResponse";
  }
}

export class NotSupported extends ProviderError {
  constructor(source: string, method: string) {
    super("NOT_SUPPORTED", `${method} is not supported by ${source}`, source, false);
    this.name = "NotSupported";
  }
}

/** 上游明确无此交易对/合约（如 PRL/BTC、QUANTUS/USDT 在已探测交易所无挂牌）。 */
export class SymbolNotFound extends ProviderError {
  constructor(source: string) {
    super("SYMBOL_NOT_FOUND", "Symbol is not listed by the upstream", source, false);
    this.name = "SymbolNotFound";
  }
}

/** 合约已挂牌但无真实成交价；不得用中间价或 mark 价冒充 last。 */
export class NoLastTrade extends ProviderError {
  constructor(source: string) {
    super("NO_LAST_TRADE", "Upstream has no last traded price", source, false);
    this.name = "NoLastTrade";
  }
}

/** 把任意异常归一化，避免原始堆栈/请求体泄露。 */
export function toProviderError(err: unknown, source: string): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof Error) return new NetworkError(source, err.name);
  return new NetworkError(source, "Unknown provider failure");
}
