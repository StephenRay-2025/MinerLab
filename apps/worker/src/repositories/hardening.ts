import type {
  CircuitBreakerState,
  IncidentRecord,
  LeaseAcquireInput,
  LeaseDecision,
  RateLimitDecision,
  SafetyPauseState,
  TaskLease,
} from "@memelab/contracts";
import {
  decideRateLimit,
  initialWindow,
  type RateLimitOptions,
  type RateLimitWindowState,
} from "../hardening/rate-limit";
import {
  decideLeaseAcquisition,
  decideLeaseRelease,
  decideLeaseRenewal,
  expiredLease,
  releasedLease,
  renewedLease,
} from "../hardening/lease";
import { pauseFromIncident, unavailablePauseState } from "../hardening/safety-pause";
import { recordIncident } from "../hardening/monitoring";

/** 稳定性加固仓储层：所有 D1 条件更新集中于此，服务层不直接拼 SQL。 */

function num(value: unknown): number {
  return Number(value ?? 0);
}

function str(value: unknown): string {
  return value == null ? "" : String(value);
}

function nullableStr(value: unknown): string | null {
  return value == null ? null : String(value);
}

function leaseFromRow(row: Record<string, unknown>): TaskLease {
  return {
    resourceKey: str(row.resource_key),
    ownerId: str(row.owner_id),
    idempotencyKey: str(row.idempotency_key),
    acquiredAt: num(row.acquired_at),
    expiresAt: num(row.expires_at),
    renewedAt: num(row.renewed_at),
    version: num(row.version),
    status: str(row.status) as TaskLease["status"],
  };
}

function circuitFromRow(row: Record<string, unknown>): CircuitBreakerState {
  return {
    key: str(row.breaker_key),
    state: str(row.state) as CircuitBreakerState["state"],
    failureCount: num(row.failure_count),
    successCount: num(row.success_count),
    openedAt: row.opened_at == null ? null : num(row.opened_at),
    nextProbeAt: row.next_probe_at == null ? null : num(row.next_probe_at),
    lastErrorCode: nullableStr(row.last_error_code),
    updatedAt: num(row.updated_at),
  };
}

function incidentFromRow(row: Record<string, unknown>): IncidentRecord {
  return {
    id: str(row.id),
    kind: str(row.kind) as IncidentRecord["kind"],
    severity: str(row.severity) as IncidentRecord["severity"],
    source: str(row.source),
    message: str(row.message),
    details: nullableStr(row.details),
    createdAt: num(row.created_at),
  };
}

export async function getLease(db: D1Database, resourceKey: string): Promise<TaskLease | null> {
  const row = await db
    .prepare("SELECT * FROM task_lease WHERE resource_key = ?")
    .bind(resourceKey)
    .first<Record<string, unknown>>();
  return row ? leaseFromRow(row) : null;
}

export async function findLeaseByIdempotencyKey(
  db: D1Database,
  idempotencyKey: string,
): Promise<TaskLease | null> {
  const row = await db
    .prepare("SELECT * FROM task_lease WHERE idempotency_key = ?")
    .bind(idempotencyKey)
    .first<Record<string, unknown>>();
  return row ? leaseFromRow(row) : null;
}

/**
 * 获取租约：先读当前状态做纯决策，再用 D1 条件更新/主键唯一约束落地。
 * 并发下只有一个写入者能改变行；冲突方重新读取并返回 HELD/DUPLICATE。
 */
export async function acquireLease(
  db: D1Database,
  input: LeaseAcquireInput,
  now: number,
): Promise<LeaseDecision> {
  const existing = await getLease(db, input.resourceKey);
  const decision = decideLeaseAcquisition(input, existing, now);
  if (!decision.granted || !decision.lease) return decision;
  const lease = decision.lease;

  if (!existing) {
    const res = await db
      .prepare(
        `INSERT OR IGNORE INTO task_lease
         (resource_key, owner_id, idempotency_key, acquired_at, expires_at, renewed_at, version, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      )
      .bind(
        lease.resourceKey,
        lease.ownerId,
        lease.idempotencyKey,
        lease.acquiredAt,
        lease.expiresAt,
        lease.renewedAt,
        lease.version,
      )
      .run();
    if (Number(res.meta?.changes ?? 0) > 0) return decision;
    // 主键或幂等键冲突：重新判定，避免把别处的重复执行误判为本次成功。
    const conflict = await findLeaseByIdempotencyKey(db, input.idempotencyKey);
    if (conflict) return { granted: false, reason: "DUPLICATE", lease: null };
    const raced = await getLease(db, input.resourceKey);
    return decideLeaseAcquisition(input, raced, now);
  }

  // 条件更新必须匹配实际状态：ACTIVE 但已过期、EXPIRED 均可接管；RELEASED 直接接管。
  const baseParams = [
    lease.ownerId,
    lease.idempotencyKey,
    lease.acquiredAt,
    lease.expiresAt,
    lease.renewedAt,
    lease.version,
    lease.resourceKey,
    existing.idempotencyKey,
  ];
  const where =
    existing.status === "RELEASED"
      ? "WHERE resource_key = ? AND idempotency_key = ? AND status = 'RELEASED'"
      : "WHERE resource_key = ? AND idempotency_key = ? AND status = ? AND expires_at <= ?";
  const params =
    existing.status === "RELEASED" ? baseParams : [...baseParams, existing.status, now];
  const res = await db
    .prepare(
      `UPDATE task_lease SET owner_id = ?, idempotency_key = ?, acquired_at = ?, expires_at = ?,
       renewed_at = ?, version = ?, status = 'ACTIVE' ${where}`,
    )
    .bind(...params)
    .run();
  if (Number(res.meta?.changes ?? 0) > 0) return decision;
  const raced = await getLease(db, input.resourceKey);
  return decideLeaseAcquisition(input, raced, now);
}

export async function renewLease(
  db: D1Database,
  params: { resourceKey: string; ownerId: string; idempotencyKey: string; ttlMs: number },
  now: number,
): Promise<TaskLease | null> {
  const lease = await getLease(db, params.resourceKey);
  if (
    !lease ||
    !decideLeaseRenewal(lease, params.ownerId, params.idempotencyKey, now, params.ttlMs)
  ) {
    return null;
  }
  const next = renewedLease(lease, now, params.ttlMs);
  const res = await db
    .prepare(
      `UPDATE task_lease SET expires_at = ?, renewed_at = ?, version = ?
       WHERE resource_key = ? AND idempotency_key = ? AND owner_id = ? AND version = ?
       AND status = 'ACTIVE' AND expires_at > ?`,
    )
    .bind(
      next.expiresAt,
      next.renewedAt,
      next.version,
      next.resourceKey,
      next.idempotencyKey,
      next.ownerId,
      lease.version,
      now,
    )
    .run();
  return Number(res.meta?.changes ?? 0) > 0 ? next : null;
}

export async function releaseLease(
  db: D1Database,
  params: { resourceKey: string; ownerId: string; idempotencyKey: string },
  now: number,
): Promise<TaskLease | null> {
  const lease = await getLease(db, params.resourceKey);
  if (!lease || !decideLeaseRelease(lease, params.ownerId, params.idempotencyKey)) return null;
  const next = releasedLease(lease, now);
  const res = await db
    .prepare(
      `UPDATE task_lease SET status = 'RELEASED', renewed_at = ?, version = ?
       WHERE resource_key = ? AND idempotency_key = ? AND owner_id = ? AND version = ?`,
    )
    .bind(
      next.renewedAt,
      next.version,
      next.resourceKey,
      next.idempotencyKey,
      next.ownerId,
      lease.version,
    )
    .run();
  return Number(res.meta?.changes ?? 0) > 0 ? next : null;
}

/** 过期回收：只改状态，不删除行，保留幂等与审计轨迹。 */
export async function reapExpiredLeases(db: D1Database, now: number): Promise<number> {
  const rows = await db
    .prepare("SELECT * FROM task_lease WHERE status = 'ACTIVE' AND expires_at <= ?")
    .bind(now)
    .all<Record<string, unknown>>();
  const stale = (rows.results ?? []).map(leaseFromRow).map(expiredLease);
  for (const lease of stale) {
    await db
      .prepare(
        "UPDATE task_lease SET status = 'EXPIRED' WHERE resource_key = ? AND status = 'ACTIVE' AND expires_at <= ?",
      )
      .bind(lease.resourceKey, now)
      .run();
  }
  return stale.length;
}

export async function countActiveLeases(db: D1Database, now: number): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM task_lease WHERE status = 'ACTIVE' AND expires_at > ?")
    .bind(now)
    .first<{ n: number }>();
  return num(row?.n);
}

export async function getCircuitState(
  db: D1Database,
  key: string,
  now: number,
): Promise<CircuitBreakerState> {
  const row = await db
    .prepare("SELECT * FROM circuit_breaker_state WHERE breaker_key = ?")
    .bind(key)
    .first<Record<string, unknown>>();
  if (row) return circuitFromRow(row);
  const initial: CircuitBreakerState = {
    key,
    state: "CLOSED",
    failureCount: 0,
    successCount: 0,
    openedAt: null,
    nextProbeAt: null,
    lastErrorCode: null,
    updatedAt: now,
  };
  await saveCircuitState(db, initial);
  return initial;
}

export async function saveCircuitState(db: D1Database, state: CircuitBreakerState): Promise<void> {
  await db
    .prepare(
      `INSERT INTO circuit_breaker_state
       (breaker_key, state, failure_count, success_count, opened_at, next_probe_at, last_error_code, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(breaker_key) DO UPDATE SET
         state = excluded.state, failure_count = excluded.failure_count,
         success_count = excluded.success_count, opened_at = excluded.opened_at,
         next_probe_at = excluded.next_probe_at, last_error_code = excluded.last_error_code,
         updated_at = excluded.updated_at`,
    )
    .bind(
      state.key,
      state.state,
      state.failureCount,
      state.successCount,
      state.openedAt,
      state.nextProbeAt,
      state.lastErrorCode,
      state.updatedAt,
    )
    .run();
}

export async function listCircuitStates(db: D1Database): Promise<CircuitBreakerState[]> {
  const rows = await db
    .prepare("SELECT * FROM circuit_breaker_state")
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(circuitFromRow);
}

export async function getRateLimitState(
  db: D1Database,
  key: string,
  now: number,
): Promise<RateLimitWindowState> {
  const row = await db
    .prepare("SELECT * FROM rate_limit_counter WHERE counter_key = ?")
    .bind(key)
    .first<Record<string, unknown>>();
  if (!row) return initialWindow(key, now);
  return {
    key: str(row.counter_key),
    windowStart: num(row.window_start),
    cost: num(row.cost),
    updatedAt: num(row.updated_at),
  };
}

export async function saveRateLimitState(
  db: D1Database,
  state: RateLimitWindowState,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO rate_limit_counter (counter_key, window_start, cost, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(counter_key) DO UPDATE SET window_start = excluded.window_start,
         cost = excluded.cost, updated_at = excluded.updated_at`,
    )
    .bind(state.key, state.windowStart, state.cost, state.updatedAt)
    .run();
}

/** 状态查询用的限流摘要：只计算不消耗配额。 */
export async function listRateLimitDecisions(
  db: D1Database,
  now: number,
  options: RateLimitOptions,
): Promise<RateLimitDecision[]> {
  const rows = await db
    .prepare("SELECT counter_key FROM rate_limit_counter")
    .all<{ counter_key: string }>();
  const decisions: RateLimitDecision[] = [];
  for (const row of rows.results ?? []) {
    const key = str(row.counter_key);
    const state = await getRateLimitState(db, key, now);
    decisions.push(decideRateLimit(state, now, 0, options));
  }
  return decisions;
}

/** 安全暂停状态由最新 PAUSE/RESUME 事件推导；读取失败时按已暂停处理。 */
export async function getSafetyPause(db: D1Database, now: number): Promise<SafetyPauseState> {
  try {
    const row = await db
      .prepare(
        `SELECT kind, message, created_at FROM incident_log
         WHERE kind IN ('PAUSE', 'RESUME') ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .first<Record<string, unknown>>();
    if (!row)
      return { active: false, reason: null, pausedAt: null, resumedAt: null, updatedAt: now };
    return pauseFromIncident(
      str(row.kind) as "PAUSE" | "RESUME",
      nullableStr(row.message),
      num(row.created_at),
    );
  } catch {
    return unavailablePauseState(now);
  }
}

export async function setSafetyPause(
  db: D1Database,
  reason: string,
  now: number,
): Promise<IncidentRecord> {
  return recordIncident(db, {
    kind: "PAUSE",
    severity: "error",
    source: "safety-pause",
    message: reason,
    now,
  });
}

export async function clearSafetyPause(db: D1Database, now: number): Promise<IncidentRecord> {
  return recordIncident(db, {
    kind: "RESUME",
    severity: "info",
    source: "safety-pause",
    message: "safety pause cleared",
    now,
  });
}

export async function listIncidents(db: D1Database, limit = 50): Promise<IncidentRecord[]> {
  const rows = await db
    .prepare("SELECT * FROM incident_log ORDER BY created_at DESC LIMIT ?")
    .bind(Math.min(200, Math.max(1, Math.floor(limit))))
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(incidentFromRow);
}
