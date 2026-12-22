import type { FetchLike } from "./types";
import {
  ExchangeNotAvailable,
  NetworkError,
  ProviderError,
  RateLimitExceeded,
  RequestTimeout,
  toProviderError,
} from "./errors";

export interface HttpOptions {
  source: string;
  timeoutMs: number;
  /** 最多尝试次数（含首次），5xx 与网络错误才重试。 */
  maxAttempts: number;
  /** 退避基数，第 n 次重试等待 base * 2^(n-1) ms。 */
  backoffBaseMs: number;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 带超时与退避重试的 JSON GET。
 * - 429 -> RateLimitExceeded（快速失败，不重试）
 * - 5xx -> ExchangeNotAvailable（可重试）
 * - 网络/超时 -> 可重试
 * - 4xx（非 429）-> 不可重试，按上游不可用处理
 */
export async function fetchJson<T>(
  url: string,
  fetchImpl: FetchLike,
  options: HttpOptions,
  init?: RequestInit,
): Promise<T> {
  const { source, timeoutMs } = options;
  const attempts = Math.max(1, options.maxAttempts);
  const sleep = options.sleep ?? defaultSleep;
  let lastError: ProviderError = new NetworkError(source);

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { ...init, signal: controller.signal });
      clearTimeout(timer);

      if (response.status === 429) {
        throw new RateLimitExceeded(source);
      }
      if (response.status >= 500) {
        throw new ExchangeNotAvailable(source, response.status);
      }
      if (!response.ok) {
        throw new ExchangeNotAvailable(source, response.status);
      }
      return (await response.json()) as T;
    } catch (err) {
      clearTimeout(timer);
      const normalized =
        err instanceof Error && err.name === "AbortError"
          ? new RequestTimeout(source, timeoutMs)
          : toProviderError(err, source);
      lastError = normalized;

      // fail-fast：不可重试错误（含限流）立即抛出。
      if (!normalized.retryable) throw normalized;
      if (attempt === attempts - 1) break;
      await sleep(options.backoffBaseMs * 2 ** attempt);
    }
  }

  throw lastError;
}
