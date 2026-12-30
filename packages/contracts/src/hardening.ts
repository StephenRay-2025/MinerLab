import { z } from "zod";

/**
 * 稳定性加固契约（v0.9.0 / ADR-0008）。
 *
 * 约束：
 * - 所有时间戳为毫秒；只读/模拟数据，不含真实交易路径、私钥、API Secret 或账户凭证。
 * - 本契约只描述租约、熔断、限流、安全暂停、事件、资源采样与健康摘要的可观测状态。
 * - 事件文案由服务端脱敏生成，禁止把原始异常堆栈或上游响应体写入。
 */

export const HARDENING_VERSION = "0.9.0" as const;

/** 租约获取输入：同一 idempotencyKey 只代表一个逻辑任务，重复请求不会重复执行。 */
export const leaseAcquireInputSchema = z.object({
  resourceKey: z.string().min(1),
  ownerId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  ttlMs: z.number().int().positive(),
});
export type LeaseAcquireInput = z.infer<typeof leaseAcquireInputSchema>;

export const leaseStatusSchema = z.enum(["ACTIVE", "EXPIRED", "RELEASED"]);
export type LeaseStatus = z.infer<typeof leaseStatusSchema>;

export const taskLeaseSchema = z.object({
  resourceKey: z.string(),
  ownerId: z.string(),
  idempotencyKey: z.string(),
  acquiredAt: z.number().int(),
  expiresAt: z.number().int(),
  renewedAt: z.number().int(),
  version: z.number().int().min(1),
  status: leaseStatusSchema,
});
export type TaskLease = z.infer<typeof taskLeaseSchema>;

export const leaseDecisionReasonSchema = z.enum([
  "GRANTED",
  "TAKEOVER",
  "HELD",
  "DUPLICATE",
  "NOT_OWNER",
  "NOT_FOUND",
]);
export type LeaseDecisionReason = z.infer<typeof leaseDecisionReasonSchema>;

export const leaseDecisionSchema = z.object({
  granted: z.boolean(),
  reason: leaseDecisionReasonSchema,
  lease: taskLeaseSchema.nullable(),
});
export type LeaseDecision = z.infer<typeof leaseDecisionSchema>;

export const circuitStateSchema = z.enum(["CLOSED", "OPEN", "HALF_OPEN"]);
export type CircuitState = z.infer<typeof circuitStateSchema>;

export const circuitBreakerStateSchema = z.object({
  /** 熔断维度键，如 provider:binance 或 cron:discovery。 */
  key: z.string(),
  state: circuitStateSchema,
  failureCount: z.number().int().min(0),
  successCount: z.number().int().min(0),
  openedAt: z.number().int().nullable(),
  nextProbeAt: z.number().int().nullable(),
  /** 稳定错误码，不含原始异常文案。 */
  lastErrorCode: z.string().nullable(),
  updatedAt: z.number().int(),
});
export type CircuitBreakerState = z.infer<typeof circuitBreakerStateSchema>;

export const rateLimitDecisionSchema = z.object({
  allowed: z.boolean(),
  key: z.string(),
  limit: z.number().int().positive(),
  remaining: z.number().int().min(0),
  cost: z.number().int().min(0),
  resetAt: z.number().int(),
  retryAfterMs: z.number().int().min(0),
  reason: z.enum(["ALLOWED", "WINDOW_RESET", "LIMIT_EXCEEDED"]),
});
export type RateLimitDecision = z.infer<typeof rateLimitDecisionSchema>;

export const safetyPauseStateSchema = z.object({
  active: z.boolean(),
  /** 稳定原因码，如 MANUAL / FAILURE_THRESHOLD / STATE_UNAVAILABLE。 */
  reason: z.string().nullable(),
  pausedAt: z.number().int().nullable(),
  resumedAt: z.number().int().nullable(),
  updatedAt: z.number().int(),
});
export type SafetyPauseState = z.infer<typeof safetyPauseStateSchema>;

export const incidentKindSchema = z.enum([
  "FAILURE",
  "RECOVERY",
  "PAUSE",
  "RESUME",
  "CIRCUIT_OPEN",
  "CIRCUIT_CLOSED",
  "RATE_LIMIT",
  "CLEANUP",
  "BACKUP",
  "RESTORE",
]);

export const incidentSeveritySchema = z.enum(["info", "warn", "error"]);
export type IncidentSeverity = z.infer<typeof incidentSeveritySchema>;

export const incidentRecordSchema = z.object({
  id: z.string(),
  kind: incidentKindSchema,
  severity: incidentSeveritySchema,
  source: z.string(),
  /** 已脱敏的固定文案或稳定错误码，不写入堆栈、密钥或请求体。 */
  message: z.string(),
  details: z.string().nullable(),
  createdAt: z.number().int(),
});
export type IncidentRecord = z.infer<typeof incidentRecordSchema>;

export const resourceUsageSampleSchema = z.object({
  id: z.string(),
  /** 采样维度：cron / api / provider / backup。 */
  scope: z.string(),
  taskKey: z.string(),
  /** CPU 代理指标：执行耗时（毫秒）。 */
  durationMs: z.number().int().min(0),
  d1ReadRows: z.number().int().min(0),
  d1WriteRows: z.number().int().min(0),
  externalCalls: z.number().int().min(0),
  recordedAt: z.number().int(),
});
export type ResourceUsageSample = z.infer<typeof resourceUsageSampleSchema>;

export const healthStatusSchema = z.enum(["ok", "degraded"]);

export const healthReportSchema = z.object({
  status: healthStatusSchema,
  checkedAt: z.number().int(),
  leaseOrPause: z.object({
    safetyPaused: z.boolean(),
    reason: z.string().nullable(),
    activeLeases: z.number().int().min(0),
  }),
  circuit: z.object({
    openCount: z.number().int().min(0),
    halfOpenCount: z.number().int().min(0),
    keys: z.array(z.string()),
  }),
  /** 采集链路健康度（v0.9.0 预检 P1-3）：只暴露计数，不泄露错误细节。 */
  dataChain: z.object({
    healthySources: z.number().int().min(0),
    downSources: z.number().int().min(0),
    unconfiguredSources: z.number().int().min(0),
    totalSources: z.number().int().min(0),
    recentFailedJobs: z.number().int().min(0),
    recentJobRuns: z.number().int().min(0),
  }),
});
export type HealthReport = z.infer<typeof healthReportSchema>;

/** 备份快照：仅包含白名单表的原始行，不含任何密钥或绑定配置。 */
export const backupTableSchema = z.object({
  name: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())),
});
export type BackupTable = z.infer<typeof backupTableSchema>;

export const backupSnapshotSchema = z.object({
  version: z.literal("1"),
  generatedAt: z.number().int(),
  tables: z.array(backupTableSchema),
});
export type BackupSnapshot = z.infer<typeof backupSnapshotSchema>;

/** G4 出口回推与熔断联动状态（ADR-0014）：只暴露计数与稳定错误码。 */
export const egressLinkStatusSchema = z.object({
  checkedAt: z.number().int(),
  /** 策略 C 是否启用（关闭时 Worker 不参与出口联动）。 */
  enabled: z.boolean(),
  lastIngestAt: z.number().int().nullable(),
  calls: z.object({
    success24h: z.number().int().min(0),
    failed24h: z.number().int().min(0),
  }),
  dataChain: z.object({
    healthy: z.number().int().min(0),
    degraded: z.number().int().min(0),
    down: z.number().int().min(0),
    notConfigured: z.number().int().min(0),
    configured: z.number().int().min(0),
    lastSuccessAt: z.number().int().nullable(),
  }),
  sources: z.array(
    z.object({
      sourceId: z.string(),
      status: z.string(),
      lastCheckedAt: z.number().int().nullable(),
      lastSuccessAt: z.number().int().nullable(),
      lastErrorCode: z.string().nullable(),
      circuitState: z.string(),
      circuitFailureCount: z.number().int().min(0),
    }),
  ),
});
export type EgressLinkStatus = z.infer<typeof egressLinkStatusSchema>;

/** /api/v1/hardening/status 摘要；所有字段均为安全可公开的非敏感状态。 */
export const hardeningStatusSchema = z.object({
  status: healthStatusSchema,
  checkedAt: z.number().int(),
  safetyPause: safetyPauseStateSchema,
  circuits: z.array(circuitBreakerStateSchema),
  rateLimits: z.array(rateLimitDecisionSchema),
  activeLeases: z.number().int().min(0),
  recentIncidents: z.array(incidentRecordSchema),
});
export type HardeningStatus = z.infer<typeof hardeningStatusSchema>;
