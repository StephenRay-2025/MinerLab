import type { RateLimitDecision } from "@memelab/contracts";

/**
 * H003：跨请求持久化窗口限流（纯函数）。
 * 与 v0.2.0 的单请求时间戳限流不同：窗口状态存 D1，多次请求/多个 Worker 共享同一计数。
 */

export interface RateLimitWindowState {
  key: string;
  windowStart: number;
  cost: number;
  updatedAt: number;
}

export interface RateLimitOptions {
  windowMs: number;
  limit: number;
}

export function initialWindow(key: string, now: number): RateLimitWindowState {
  return { key, windowStart: now, cost: 0, updatedAt: now };
}

/** 纯决策：窗口过期则重置计数；超限返回拒绝与重试等待时间。 */
export function decideRateLimit(
  state: RateLimitWindowState,
  now: number,
  cost: number,
  options: RateLimitOptions,
): RateLimitDecision {
  const limit = Math.max(0, Math.floor(options.limit));
  const windowMs = Math.max(1, Math.floor(options.windowMs));
  const fresh = now - state.windowStart >= windowMs;
  const windowStart = fresh ? now : state.windowStart;
  const resetAt = windowStart + windowMs;
  const current = fresh || !Number.isFinite(state.cost) ? 0 : Math.max(0, state.cost);
  const weight = Number.isFinite(cost) && cost > 0 ? Math.floor(cost) : 0;

  if (limit <= 0 || current + weight > limit) {
    return {
      allowed: false,
      key: state.key,
      limit,
      remaining: Math.max(0, limit - current),
      cost: current,
      resetAt,
      retryAfterMs: Math.max(0, resetAt - now),
      reason: "LIMIT_EXCEEDED",
    };
  }

  return {
    allowed: true,
    key: state.key,
    limit,
    remaining: limit - current - weight,
    cost: current + weight,
    resetAt,
    retryAfterMs: 0,
    reason: fresh ? "WINDOW_RESET" : "ALLOWED",
  };
}

/** 放行后写入的新窗口状态；拒绝时不得调用，避免计数被放大。 */
export function consumedWindow(
  state: RateLimitWindowState,
  decision: RateLimitDecision,
  now: number,
): RateLimitWindowState {
  return {
    ...state,
    windowStart: decision.reason === "WINDOW_RESET" ? now : state.windowStart,
    cost: decision.cost,
    updatedAt: now,
  };
}
