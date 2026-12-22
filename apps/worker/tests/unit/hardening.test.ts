import type { LeaseAcquireInput, TaskLease } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import {
  decideLeaseAcquisition,
  decideLeaseRelease,
  decideLeaseRenewal,
  expiredLease,
  makeLease,
  renewedLease,
} from "../../src/hardening/lease";
import {
  DEFAULT_CIRCUIT_OPTIONS,
  decideCircuitCall,
  initialCircuitState,
  recordCircuitFailure,
  recordCircuitSuccess,
} from "../../src/hardening/circuit-breaker";
import { buildCleanupPlan, chunkIds } from "../../src/hardening/cleanup";
import { sanitizeMessage } from "../../src/hardening/monitoring";
import { consumedWindow, decideRateLimit, initialWindow } from "../../src/hardening/rate-limit";
import { shouldAdvanceCursor } from "../../src/hardening/resume";
import { decideTaskExecution, pausedState, resumedState } from "../../src/hardening/safety-pause";

const input: LeaseAcquireInput = {
  resourceKey: "cron:discovery",
  ownerId: "worker-a",
  idempotencyKey: "run-1",
  ttlMs: 1000,
};

function activeLease(overrides: Partial<TaskLease> = {}): TaskLease {
  return { ...makeLease(input, 100), ...overrides };
}

describe("H001 lease decisions", () => {
  it("grants a lease when no holder exists", () => {
    const decision = decideLeaseAcquisition(input, null, 100);
    expect(decision.granted).toBe(true);
    expect(decision.reason).toBe("GRANTED");
    expect(decision.lease?.expiresAt).toBe(1100);
  });

  it("does not preempt an active holder", () => {
    const holder = activeLease();
    const decision = decideLeaseAcquisition(
      { ...input, ownerId: "worker-b", idempotencyKey: "run-2" },
      holder,
      200,
    );
    expect(decision).toMatchObject({ granted: false, reason: "HELD" });
    expect(decision.lease?.ownerId).toBe("worker-a");
  });

  it("rejects duplicate idempotency keys even after release", () => {
    const released = { ...activeLease(), status: "RELEASED" as const };
    const decision = decideLeaseAcquisition(input, released, 5000);
    expect(decision.reason).toBe("DUPLICATE");
  });

  it("takes over an expired lease with a fresh idempotency key", () => {
    const stale = expiredLease(activeLease());
    const decision = decideLeaseAcquisition(
      { ...input, ownerId: "worker-b", idempotencyKey: "run-2" },
      stale,
      5000,
    );
    expect(decision.reason).toBe("TAKEOVER");
    expect(decision.lease?.ownerId).toBe("worker-b");
  });

  it("only lets the owner renew and release", () => {
    const lease = activeLease();
    expect(decideLeaseRenewal(lease, "worker-a", "run-1", 200, 1000)).toBe(true);
    expect(decideLeaseRenewal(lease, "worker-b", "run-1", 200, 1000)).toBe(false);
    expect(decideLeaseRelease(lease, "worker-a", "run-1")).toBe(true);
    expect(decideLeaseRelease(lease, "worker-a", "run-2")).toBe(false);
    expect(renewedLease(lease, 200, 1000).version).toBe(2);
  });

  it("rejects invalid TTL", () => {
    expect(() => decideLeaseAcquisition({ ...input, ttlMs: 0 }, null, 0)).toThrow(RangeError);
  });
});

describe("H002 resume cursor", () => {
  it("advances only forward", () => {
    const cursor = {
      source: "binance",
      cursorType: "slot" as const,
      cursorValue: 100,
      updatedAt: 1,
    };
    expect(shouldAdvanceCursor(cursor, 99)).toBe(false);
    expect(shouldAdvanceCursor(cursor, 100)).toBe(false);
    expect(shouldAdvanceCursor(cursor, 101)).toBe(true);
    expect(shouldAdvanceCursor(cursor, Number.NaN)).toBe(false);
    expect(shouldAdvanceCursor(null, 0)).toBe(true);
  });
});

describe("H003 circuit breaker", () => {
  const opts = { failureThreshold: 2, cooldownMs: 1000, halfOpenProbes: 1 };

  it("transitions CLOSED -> OPEN -> HALF_OPEN -> CLOSED", () => {
    let state = initialCircuitState("provider:binance", 0);
    state = recordCircuitFailure(state, "UPSTREAM_5XX", 100, opts);
    expect(state.state).toBe("CLOSED");
    state = recordCircuitFailure(state, "UPSTREAM_5XX", 200, opts);
    expect(state.state).toBe("OPEN");
    expect(state.nextProbeAt).toBe(1200);

    expect(decideCircuitCall(state, 500, opts)).toMatchObject({
      allowed: false,
      reason: "FAST_FAIL",
    });
    const probe = decideCircuitCall(state, 1200, opts);
    expect(probe).toMatchObject({ allowed: true, reason: "PROBE" });
    expect(probe.nextState.state).toBe("HALF_OPEN");

    state = recordCircuitSuccess(probe.nextState, 1300, opts);
    expect(state.state).toBe("CLOSED");
    expect(state.failureCount).toBe(0);
  });

  it("reopens immediately when a half-open probe fails", () => {
    const open = recordCircuitFailure(
      recordCircuitFailure(initialCircuitState("k", 0), "E", 0, opts),
      "E",
      10,
      opts,
    );
    const probe = decideCircuitCall(open, 2000, opts).nextState;
    const reopened = recordCircuitFailure(probe, "E", 2100, opts);
    expect(reopened.state).toBe("OPEN");
    expect(reopened.nextProbeAt).toBe(3100);
  });

  it("uses defaults when no options are supplied", () => {
    expect(DEFAULT_CIRCUIT_OPTIONS.failureThreshold).toBe(3);
    expect(decideCircuitCall(initialCircuitState("k", 0), 0).allowed).toBe(true);
  });
});

describe("H003 rate limit", () => {
  const opts = { windowMs: 1000, limit: 3 };

  it("counts cost in a fixed window and resets after expiry", () => {
    const first = decideRateLimit(initialWindow("k", 100), 100, 2, opts);
    expect(first).toMatchObject({ allowed: true, reason: "ALLOWED", remaining: 1 });
    const state = consumedWindow(initialWindow("k", 100), first, 100);
    const denied = decideRateLimit(state, 200, 2, opts);
    expect(denied).toMatchObject({ allowed: false, reason: "LIMIT_EXCEEDED", retryAfterMs: 900 });
    const reset = decideRateLimit(state, 1100, 3, opts);
    expect(reset).toMatchObject({ allowed: true, reason: "WINDOW_RESET", remaining: 0 });
  });

  it("rejects a zero limit", () => {
    expect(decideRateLimit(initialWindow("k", 0), 0, 1, { windowMs: 1000, limit: 0 }).allowed).toBe(
      false,
    );
  });
});

describe("H003 safety pause", () => {
  it("fails safe on missing state but keeps health available", () => {
    expect(decideTaskExecution(null, "COLLECTION", 0)).toMatchObject({ skip: true });
    expect(decideTaskExecution(null, "HEALTH", 0)).toMatchObject({ skip: false });
  });

  it("skips business tasks while paused and resumes after clear", () => {
    const paused = pausedState("MANUAL", 10);
    expect(decideTaskExecution(paused, "SIGNAL", 11).skip).toBe(true);
    expect(decideTaskExecution(resumedState(20), "TRADING", 21).skip).toBe(false);
  });
});

describe("H004 cleanup planning", () => {
  it("builds a capped four-table plan and chunks ids", () => {
    const plan = buildCleanupPlan({ now: 10_000, retentionMs: 1000, batchLimit: 5000 });
    expect(plan).toHaveLength(4);
    expect(plan[0]).toMatchObject({ table: "provider_call_log", cutoff: 9000, limit: 1000 });
    expect(chunkIds(["a", "b", "c"], 2)).toEqual([["a", "b"], ["c"]]);
    expect(() => buildCleanupPlan({ now: 0, retentionMs: 0 })).toThrow(RangeError);
  });
});

describe("H006 message sanitization", () => {
  it("redacts secrets and truncates", () => {
    const message = sanitizeMessage("Bearer abc123 sk-abcdefgh api_key=secret fail");
    expect(message).not.toContain("abc123");
    expect(message).not.toContain("secret");
    expect(sanitizeMessage("x".repeat(500)).length).toBe(200);
  });
});
