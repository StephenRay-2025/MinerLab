import type { LeaseAcquireInput, LeaseDecision, TaskLease } from "@memelab/contracts";

/**
 * H001：租约/幂等的纯决策逻辑。
 * 这里不碰 D1，只回答「给定当前租约，本次请求应当如何处置」；
 * 仓储层用 D1 条件更新保证决策与写入的原子性。
 */

export function isLeaseActive(lease: TaskLease, now: number): boolean {
  return lease.status === "ACTIVE" && lease.expiresAt > now;
}

export function makeLease(input: LeaseAcquireInput, now: number): TaskLease {
  if (!Number.isFinite(input.ttlMs) || input.ttlMs <= 0) {
    throw new RangeError("ttlMs must be a positive finite number");
  }
  return {
    resourceKey: input.resourceKey,
    ownerId: input.ownerId,
    idempotencyKey: input.idempotencyKey,
    acquiredAt: now,
    expiresAt: now + input.ttlMs,
    renewedAt: now,
    version: 1,
    status: "ACTIVE",
  };
}

/**
 * 获取决策：
 * - 相同 idempotency_key 永远返回 DUPLICATE（含已释放/已过期的行），防重复执行。
 * - 不同 key 且租约仍有效 -> HELD，不抢占。
 * - 不同 key 且租约已过期/已释放 -> 接管（TAKEOVER）。
 */
export function decideLeaseAcquisition(
  input: LeaseAcquireInput,
  existing: TaskLease | null,
  now: number,
): LeaseDecision {
  if (!Number.isFinite(input.ttlMs) || input.ttlMs <= 0) {
    throw new RangeError("ttlMs must be a positive finite number");
  }
  if (existing?.idempotencyKey === input.idempotencyKey) {
    return { granted: false, reason: "DUPLICATE", lease: null };
  }
  if (existing && isLeaseActive(existing, now)) {
    return { granted: false, reason: "HELD", lease: existing };
  }
  const lease = makeLease(input, now);
  return { granted: true, reason: existing ? "TAKEOVER" : "GRANTED", lease };
}

/** 续期只能由持有者且租约未过期时执行，version 递增便于乐观并发排查。 */
export function decideLeaseRenewal(
  lease: TaskLease,
  ownerId: string,
  idempotencyKey: string,
  now: number,
  ttlMs: number,
): boolean {
  return (
    lease.ownerId === ownerId &&
    lease.idempotencyKey === idempotencyKey &&
    isLeaseActive(lease, now) &&
    Number.isFinite(ttlMs) &&
    ttlMs > 0
  );
}

export function renewedLease(lease: TaskLease, now: number, ttlMs: number): TaskLease {
  return {
    ...lease,
    expiresAt: now + ttlMs,
    renewedAt: now,
    version: lease.version + 1,
  };
}

/** 释放只能由持有者执行；保留行与 idempotency_key 供后续幂等判定。 */
export function decideLeaseRelease(
  lease: TaskLease,
  ownerId: string,
  idempotencyKey: string,
): boolean {
  return lease.ownerId === ownerId && lease.idempotencyKey === idempotencyKey;
}

export function releasedLease(lease: TaskLease, now: number): TaskLease {
  return { ...lease, status: "RELEASED", renewedAt: now, version: lease.version + 1 };
}

/** 过期回收只改变状态，不删除行，保留幂等审计轨迹。 */
export function expiredLease(lease: TaskLease): TaskLease {
  return { ...lease, status: "EXPIRED" };
}
