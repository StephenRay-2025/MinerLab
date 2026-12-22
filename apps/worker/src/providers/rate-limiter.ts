import type { ProviderDescribe } from "@memelab/contracts";
import { RateLimitExceeded } from "./errors";

/**
 * 轻量限流（v0.2.0 / ADR-0001）：时间戳判断 + cost 权重，无常驻队列。
 * 状态可由外部持久化（D1/KV）后重新注入，适配 Workers 无状态执行模型。
 */
export interface RateLimitState {
  /** 窗口起始时间戳（毫秒）。 */
  windowStart: number;
  /** 当前窗口累计 cost。 */
  cost: number;
}

export interface RateLimiterOptions {
  now: () => number;
  windowMs?: number;
  /** 超时时是否快速失败（默认 true）。 */
  failFast?: boolean;
}

export class RateLimiter {
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly failFast: boolean;

  constructor(
    private readonly describe: ProviderDescribe,
    options: RateLimiterOptions,
  ) {
    this.now = options.now;
    this.windowMs = options.windowMs ?? 60_000;
    this.failFast = options.failFast ?? true;
  }

  /** 判断一次调用是否被允许；超限抛 RateLimitExceeded（fail-fast）。 */
  check(state: RateLimitState, cost: number): RateLimitState {
    const now = this.now();
    const budget = this.describe.costBudgetPerMinute;
    if (budget <= 0) return { windowStart: now, cost: state.cost + cost };

    const inWindow = now - state.windowStart < this.windowMs;
    const currentCost = inWindow ? state.cost : 0;
    const windowStart = inWindow ? state.windowStart : now;

    if (currentCost + cost > budget) {
      if (this.failFast) throw new RateLimitExceeded(this.describe.id);
      // 非 fail-fast 时通过把窗口起点前移，迫使调用方等待下一窗口。
      return { windowStart: now, cost: cost > budget ? 0 : cost };
    }
    return { windowStart, cost: currentCost + cost };
  }
}
