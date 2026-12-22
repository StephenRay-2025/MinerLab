import type { CircuitBreakerState } from "@memelab/contracts";

/**
 * H003：跨请求持久化熔断状态机（纯函数）。
 * CLOSED --失败阈值--> OPEN --冷却结束+探针--> HALF_OPEN --探针成功--> CLOSED
 * OPEN 期间快速失败，不向上游放大流量；HALF_OPEN 只放少量探针。
 */

export interface CircuitBreakerOptions {
  /** 连续失败达到该值即打开熔断。 */
  failureThreshold: number;
  /** OPEN 后的冷却窗口（毫秒）。 */
  cooldownMs: number;
  /** HALF_OPEN 下转入 CLOSED 所需的成功探针数。 */
  halfOpenProbes: number;
}

export const DEFAULT_CIRCUIT_OPTIONS: CircuitBreakerOptions = {
  failureThreshold: 3,
  cooldownMs: 60_000,
  halfOpenProbes: 1,
};

export type CircuitCallReason = "ALLOWED" | "PROBE" | "FAST_FAIL";

export interface CircuitCallDecision {
  allowed: boolean;
  reason: CircuitCallReason;
  nextState: CircuitBreakerState;
}

function normalizedOptions(options: CircuitBreakerOptions): CircuitBreakerOptions {
  return {
    failureThreshold: Math.max(1, Math.floor(options.failureThreshold)),
    cooldownMs: Math.max(0, Math.floor(options.cooldownMs)),
    halfOpenProbes: Math.max(1, Math.floor(options.halfOpenProbes)),
  };
}

export function initialCircuitState(key: string, now: number): CircuitBreakerState {
  return {
    key,
    state: "CLOSED",
    failureCount: 0,
    successCount: 0,
    openedAt: null,
    nextProbeAt: null,
    lastErrorCode: null,
    updatedAt: now,
  };
}

function opening(
  state: CircuitBreakerState,
  now: number,
  options: CircuitBreakerOptions,
): CircuitBreakerState {
  return {
    ...state,
    state: "OPEN",
    openedAt: now,
    nextProbeAt: now + options.cooldownMs,
    successCount: 0,
    updatedAt: now,
  };
}

/** 判断本次调用是否放行；返回建议的下一个状态，由仓储层持久化。 */
export function decideCircuitCall(
  state: CircuitBreakerState,
  now: number,
  options: CircuitBreakerOptions = DEFAULT_CIRCUIT_OPTIONS,
): CircuitCallDecision {
  const opts = normalizedOptions(options);
  if (state.state === "CLOSED") {
    return { allowed: true, reason: "ALLOWED", nextState: state };
  }
  if (state.state === "OPEN") {
    if (state.nextProbeAt != null && now >= state.nextProbeAt) {
      return {
        allowed: true,
        reason: "PROBE",
        nextState: {
          ...state,
          state: "HALF_OPEN",
          successCount: 0,
          nextProbeAt: null,
          updatedAt: now,
        },
      };
    }
    return { allowed: false, reason: "FAST_FAIL", nextState: state };
  }
  if (state.successCount >= opts.halfOpenProbes) {
    return { allowed: false, reason: "FAST_FAIL", nextState: state };
  }
  return { allowed: true, reason: "PROBE", nextState: state };
}

/** 记录失败；达到阈值或探针失败即 OPEN，并重置冷却窗口。 */
export function recordCircuitFailure(
  state: CircuitBreakerState,
  errorCode: string,
  now: number,
  options: CircuitBreakerOptions = DEFAULT_CIRCUIT_OPTIONS,
): CircuitBreakerState {
  const opts = normalizedOptions(options);
  const failureCount = state.failureCount + 1;
  const failed: CircuitBreakerState = {
    ...state,
    failureCount,
    lastErrorCode: errorCode,
    updatedAt: now,
  };
  if (state.state === "CLOSED" && failureCount < opts.failureThreshold) return failed;
  return opening(failed, now, opts);
}

/** 记录成功；HALF_OPEN 累计探针成功后关闭，CLOSED 下逐步清零失败计数。 */
export function recordCircuitSuccess(
  state: CircuitBreakerState,
  now: number,
  options: CircuitBreakerOptions = DEFAULT_CIRCUIT_OPTIONS,
): CircuitBreakerState {
  const opts = normalizedOptions(options);
  if (state.state === "HALF_OPEN") {
    const successCount = state.successCount + 1;
    if (successCount >= opts.halfOpenProbes) {
      return {
        ...state,
        state: "CLOSED",
        failureCount: 0,
        successCount: 0,
        openedAt: null,
        nextProbeAt: null,
        lastErrorCode: null,
        updatedAt: now,
      };
    }
    return { ...state, successCount, updatedAt: now };
  }
  if (state.state === "CLOSED") {
    return {
      ...state,
      failureCount: Math.max(0, state.failureCount - 1),
      successCount: state.successCount + 1,
      updatedAt: now,
    };
  }
  // OPEN 状态下的成功视为陈旧结果，不改变熔断状态。
  return { ...state, updatedAt: now };
}

export function resetCircuit(state: CircuitBreakerState, now: number): CircuitBreakerState {
  return {
    ...state,
    state: "CLOSED",
    failureCount: 0,
    successCount: 0,
    openedAt: null,
    nextProbeAt: null,
    lastErrorCode: null,
    updatedAt: now,
  };
}

export function circuitSummary(states: CircuitBreakerState[]): {
  openCount: number;
  halfOpenCount: number;
  keys: string[];
} {
  const keys: string[] = [];
  let openCount = 0;
  let halfOpenCount = 0;
  for (const state of states) {
    if (state.state === "OPEN") {
      openCount += 1;
      keys.push(state.key);
    } else if (state.state === "HALF_OPEN") {
      halfOpenCount += 1;
      keys.push(state.key);
    }
  }
  return { openCount, halfOpenCount, keys };
}
