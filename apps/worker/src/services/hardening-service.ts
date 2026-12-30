import type {
  BackupSnapshot,
  CircuitBreakerState,
  EgressLinkStatus,
  HardeningStatus,
  HealthReport,
  IncidentRecord,
  LeaseAcquireInput,
  LeaseDecision,
  RateLimitDecision,
  ResourceUsageSample,
  SafetyPauseState,
  TaskLease,
} from "@memelab/contracts";
import { exportBackup, restoreBackup, type RestoreReport } from "../hardening/backup";
import {
  DEFAULT_CIRCUIT_OPTIONS,
  decideCircuitCall,
  recordCircuitFailure,
  recordCircuitSuccess,
  resetCircuit,
  type CircuitBreakerOptions,
  circuitSummary,
} from "../hardening/circuit-breaker";
import {
  inspectCleanup,
  runCleanup,
  type CleanupOptions,
  type CleanupResult,
} from "../hardening/cleanup";
import {
  recordIncident,
  recordResourceSample,
  type ResourceSampleInput,
} from "../hardening/monitoring";
import { decideRateLimit, consumedWindow, type RateLimitOptions } from "../hardening/rate-limit";
import {
  commitResumeCursor,
  readResumeCursor,
  runResumable,
  type ResumableResult,
  type ResumeCursorType,
} from "../hardening/resume";
import { decideTaskExecution, type TaskCategory } from "../hardening/safety-pause";
import { EGRESS_COLLECTION_ENABLED } from "../providers/availability";
import { countProviderCallsSince, getSourceHealthSummary } from "../repositories/market-data";
import { listSources } from "../repositories/job-runs";
import * as store from "../repositories/hardening";
import { getKillSwitch } from "../repositories/portfolio-risk";

/** 默认限流：每分钟 60 次调用（0 成本配额不用于生产放行）。 */
export const DEFAULT_RATE_LIMIT_OPTIONS: RateLimitOptions = { windowMs: 60_000, limit: 60 };

export class SafetyPauseError extends Error {
  readonly code = "SAFETY_PAUSE_ACTIVE";

  constructor(reason: string) {
    super(`Task skipped by safety pause (${reason})`);
    this.name = "SafetyPauseError";
  }
}

export interface HardeningServiceOptions {
  db: D1Database;
  now?: () => number;
  circuitOptions?: CircuitBreakerOptions;
  rateLimitOptions?: RateLimitOptions;
}

/** H001–H006 的统一服务门面：所有稳定性能力由此暴露给端点/Cron。 */
export class HardeningService {
  readonly db: D1Database;
  readonly circuitOptions: CircuitBreakerOptions;
  readonly rateLimitOptions: RateLimitOptions;

  constructor(private readonly options: HardeningServiceOptions) {
    this.db = options.db;
    this.circuitOptions = options.circuitOptions ?? DEFAULT_CIRCUIT_OPTIONS;
    this.rateLimitOptions = options.rateLimitOptions ?? DEFAULT_RATE_LIMIT_OPTIONS;
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  acquireLease(input: LeaseAcquireInput): Promise<LeaseDecision> {
    return store.acquireLease(this.db, input, this.now());
  }

  renewLease(params: {
    resourceKey: string;
    ownerId: string;
    idempotencyKey: string;
    ttlMs: number;
  }): Promise<TaskLease | null> {
    return store.renewLease(this.db, params, this.now());
  }

  releaseLease(params: {
    resourceKey: string;
    ownerId: string;
    idempotencyKey: string;
  }): Promise<TaskLease | null> {
    return store.releaseLease(this.db, params, this.now());
  }

  reapExpiredLeases(): Promise<number> {
    return store.reapExpiredLeases(this.db, this.now());
  }

  readResumeCursor(source: string) {
    return readResumeCursor(this.db, source);
  }

  commitResumeCursor(
    source: string,
    cursorType: ResumeCursorType,
    value: number,
  ): Promise<boolean> {
    return commitResumeCursor(this.db, source, cursorType, value, this.now());
  }

  runResumable<T>(options: {
    source: string;
    cursorType: ResumeCursorType;
    initialValue?: number;
    run: (from: number) => Promise<{ value: number; result: T }>;
  }): Promise<ResumableResult<T>> {
    return runResumable(this.db, { ...options, now: this.now() });
  }

  /** 熔断调用门禁：OPEN 时快速失败；冷却结束自动切 HALF_OPEN 放探针。 */
  async checkCircuit(key: string): Promise<{ state: CircuitBreakerState; allowed: boolean }> {
    const now = this.now();
    const current = await store.getCircuitState(this.db, key, now);
    const decision = decideCircuitCall(current, now, this.circuitOptions);
    if (decision.nextState !== current) await store.saveCircuitState(this.db, decision.nextState);
    return { state: decision.nextState, allowed: decision.allowed };
  }

  async recordCircuitFailure(key: string, errorCode: string): Promise<CircuitBreakerState> {
    const now = this.now();
    const current = await store.getCircuitState(this.db, key, now);
    const next = recordCircuitFailure(current, errorCode, now, this.circuitOptions);
    await store.saveCircuitState(this.db, next);
    if (next.state === "OPEN" && current.state !== "OPEN") {
      await recordIncident(this.db, {
        kind: "CIRCUIT_OPEN",
        severity: "error",
        source: key,
        message: `circuit opened: ${key}`,
        now,
      });
      // 故障安全：熔断打开即全局暂停，避免其他任务继续放大上游压力。
      await store.setSafetyPause(this.db, `CIRCUIT_OPEN:${key}`, now);
    }
    return next;
  }

  async recordCircuitSuccess(key: string): Promise<CircuitBreakerState> {
    const now = this.now();
    const current = await store.getCircuitState(this.db, key, now);
    const next = recordCircuitSuccess(current, now, this.circuitOptions);
    await store.saveCircuitState(this.db, next);
    const closed = next.state === "CLOSED" && current.state !== "CLOSED";
    if (closed) {
      await recordIncident(this.db, {
        kind: "RECOVERY",
        severity: "info",
        source: key,
        message: `circuit recovered: ${key}`,
        now,
      });
      const pause = await store.getSafetyPause(this.db, now);
      if (pause.reason?.startsWith("CIRCUIT_OPEN:")) await store.clearSafetyPause(this.db, now);
    }
    return next;
  }

  /**
   * G4 出口回推失败联动（ADR-0014）：按源熔断失败计数 +1 并写事件。
   * 单源故障不触发全局安全暂停——整体停机由全局熔断、Kill Switch 与
   * 组合层数据链质量闸（DATA_CHAIN_UNAVAILABLE）负责，避免一个源失败拖垮全部任务。
   */
  async recordEgressFailure(key: string, errorCode: string): Promise<CircuitBreakerState> {
    const now = this.now();
    const current = await store.getCircuitState(this.db, key, now);
    const next = recordCircuitFailure(current, errorCode, now, this.circuitOptions);
    await store.saveCircuitState(this.db, next);
    if (next.state === "OPEN" && current.state !== "OPEN") {
      await recordIncident(this.db, {
        kind: "CIRCUIT_OPEN",
        severity: "error",
        source: key,
        message: `egress circuit opened: ${key}`,
        now,
      });
    } else {
      await recordIncident(this.db, {
        kind: "FAILURE",
        severity: "warn",
        source: key,
        message: `egress ingest failure: ${errorCode}`,
        now,
      });
    }
    return next;
  }

  /**
   * 策略 C（ADR-0010）：可信 Actions 出口回推成功后，关闭对应熔断并解除由该熔断触发的安全暂停。
   * 不依赖边缘冷却窗口，避免「边缘封锁 → 全局暂停 → 出口回推无法恢复」的数据链死锁。
   */
  async recordEgressRecovery(key: string): Promise<boolean> {
    const now = this.now();
    const current = await store.getCircuitState(this.db, key, now);
    if (current.state === "CLOSED") return false;
    await store.saveCircuitState(this.db, resetCircuit(current, now));
    await recordIncident(this.db, {
      kind: "RECOVERY",
      severity: "info",
      source: key,
      message: `circuit recovered via egress ingest: ${key}`,
      now,
    });
    const pause = await store.getSafetyPause(this.db, now);
    if (pause.active && pause.reason?.startsWith("CIRCUIT_OPEN:")) {
      await store.clearSafetyPause(this.db, now);
    }
    return true;
  }

  /** 持久化窗口限流：拒绝时不写计数，放行时提交窗口状态。 */
  async checkRateLimit(key: string, cost = 1): Promise<RateLimitDecision> {
    const now = this.now();
    const state = await store.getRateLimitState(this.db, key, now);
    const decision = decideRateLimit(state, now, cost, this.rateLimitOptions);
    if (decision.allowed) {
      await store.saveRateLimitState(this.db, consumedWindow(state, decision, now));
    } else {
      await recordIncident(this.db, {
        kind: "RATE_LIMIT",
        severity: "warn",
        source: key,
        message: `rate limit exceeded: ${key}`,
        now,
      });
    }
    return decision;
  }

  getSafetyPause(): Promise<SafetyPauseState> {
    return store.getSafetyPause(this.db, this.now());
  }

  setSafetyPause(reason: string): Promise<IncidentRecord> {
    return store.setSafetyPause(this.db, reason, this.now());
  }

  clearSafetyPause(): Promise<IncidentRecord> {
    return store.clearSafetyPause(this.db, this.now());
  }

  /** 任务入口守卫：Kill Switch 或安全暂停时抛出，健康探针（HEALTH）永不跳过。 */
  async assertTaskAllowed(category: TaskCategory): Promise<void> {
    if (category !== "HEALTH" && (await getKillSwitch(this.db)).active) {
      throw new SafetyPauseError("KILL_SWITCH");
    }
    const now = this.now();
    const pause = await store.getSafetyPause(this.db, now);
    const decision = decideTaskExecution(pause, category, now);
    if (decision.skip) throw new SafetyPauseError(decision.reason ?? "SAFETY_PAUSE");
  }

  /** G4 出口回推与熔断联动状态（只读摘要，ADR-0014）。 */
  async getEgressLinkStatus(): Promise<EgressLinkStatus> {
    const now = this.now();
    const [sources, circuits, chain, calls] = await Promise.all([
      listSources(this.db),
      store.listCircuitStates(this.db),
      getSourceHealthSummary(this.db),
      countProviderCallsSince(this.db, now - 24 * 60 * 60_000),
    ]);
    const circuitByKey = new Map(circuits.map((c) => [c.key, c]));
    return {
      checkedAt: now,
      enabled: EGRESS_COLLECTION_ENABLED,
      lastIngestAt: chain.lastSuccessAt,
      calls: { success24h: calls.success, failed24h: calls.failed },
      dataChain: {
        healthy: chain.healthy,
        degraded: chain.degraded,
        down: chain.down,
        notConfigured: chain.notConfigured,
        configured: chain.configured,
        lastSuccessAt: chain.lastSuccessAt,
      },
      sources: sources.map((s) => {
        const circuit = circuitByKey.get(`provider:${s.source_id}`);
        return {
          sourceId: s.source_id,
          status: s.status,
          lastCheckedAt: s.last_checked_at,
          lastSuccessAt: s.last_success_at,
          lastErrorCode: s.last_error_code,
          circuitState: circuit?.state ?? "CLOSED",
          circuitFailureCount: circuit?.failureCount ?? 0,
        };
      }),
    };
  }

  getIncidents(limit = 50): Promise<IncidentRecord[]> {
    return store.listIncidents(this.db, limit);
  }

  async getStatus(): Promise<HardeningStatus> {
    const now = this.now();
    const [safetyPause, circuits, rateLimits, activeLeases, recentIncidents] = await Promise.all([
      store.getSafetyPause(this.db, now),
      store.listCircuitStates(this.db),
      store.listRateLimitDecisions(this.db, now, this.rateLimitOptions),
      store.countActiveLeases(this.db, now),
      store.listIncidents(this.db, 20),
    ]);
    return {
      status: safetyPause.active || circuits.some((c) => c.state === "OPEN") ? "degraded" : "ok",
      checkedAt: now,
      safetyPause,
      circuits,
      rateLimits,
      activeLeases,
      recentIncidents,
    };
  }

  /** /health 扩展摘要：任何 D1 异常都降级为 degraded，不向外泄露错误细节。 */
  async getHealthReport(): Promise<HealthReport> {
    const now = this.now();
    const emptyDataChain = {
      healthySources: 0,
      downSources: 0,
      unconfiguredSources: 0,
      totalSources: 0,
      recentFailedJobs: 0,
      recentJobRuns: 0,
    };
    try {
      const [pause, activeLeases, circuits, sourceRow, jobRow] = await Promise.all([
        store.getSafetyPause(this.db, now),
        store.countActiveLeases(this.db, now),
        store.listCircuitStates(this.db),
        this.db
          .prepare(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(CASE WHEN status = 'healthy' THEN 1 ELSE 0 END), 0) AS healthy,
                    COALESCE(SUM(CASE WHEN status = 'down' THEN 1 ELSE 0 END), 0) AS down,
                    COALESCE(SUM(CASE WHEN status = 'not_configured' THEN 1 ELSE 0 END), 0) AS unconfigured
             FROM source_status`,
          )
          .first<Record<string, unknown>>(),
        this.db
          .prepare(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed
             FROM (SELECT status FROM job_runs ORDER BY started_at DESC LIMIT 10)`,
          )
          .first<Record<string, unknown>>(),
      ]);
      const summary = circuitSummary(circuits);
      const totalSources = Number(sourceRow?.total ?? 0);
      const healthySources = Number(sourceRow?.healthy ?? 0);
      const downSources = Number(sourceRow?.down ?? 0);
      const unconfiguredSources = Number(sourceRow?.unconfigured ?? 0);
      const recentJobRuns = Number(jobRow?.total ?? 0);
      const recentFailedJobs = Number(jobRow?.failed ?? 0);
      const dataChain = {
        healthySources,
        downSources,
        unconfiguredSources,
        totalSources,
        recentFailedJobs,
        recentJobRuns,
      };
      // 全部已配置源 down 或近期连续失败时降级；not_configured 是初始态，不视为故障。
      const chainDegraded =
        (downSources > 0 && healthySources === 0 && unconfiguredSources === 0) ||
        recentFailedJobs >= 2;
      return {
        status: pause.active || summary.openCount > 0 || chainDegraded ? "degraded" : "ok",
        checkedAt: now,
        leaseOrPause: {
          safetyPaused: pause.active,
          reason: pause.reason,
          activeLeases,
        },
        circuit: summary,
        dataChain,
      };
    } catch {
      return {
        status: "degraded",
        checkedAt: now,
        leaseOrPause: { safetyPaused: true, reason: "STATE_UNAVAILABLE", activeLeases: 0 },
        circuit: { openCount: 0, halfOpenCount: 0, keys: [] },
        dataChain: emptyDataChain,
      };
    }
  }

  recordResourceSample(input: ResourceSampleInput): Promise<ResourceUsageSample> {
    return recordResourceSample(this.db, input);
  }

  exportBackup(now = this.now()): Promise<BackupSnapshot> {
    return exportBackup(this.db, now);
  }

  restoreBackup(snapshot: BackupSnapshot): Promise<RestoreReport> {
    return restoreBackup(this.db, snapshot);
  }

  inspectCleanup(options: Omit<CleanupOptions, "now">): Promise<CleanupResult[]> {
    return inspectCleanup(this.db, { ...options, now: this.now() });
  }

  runCleanup(options: Omit<CleanupOptions, "now">): Promise<CleanupResult[]> {
    return runCleanup(this.db, { ...options, now: this.now() });
  }
}

export function createHardeningService(options: HardeningServiceOptions): HardeningService {
  return new HardeningService(options);
}
