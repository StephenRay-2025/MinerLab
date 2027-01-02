import {
  activeCollectionTargets,
  blockedSources,
  EGRESS_COLLECTION_ENABLED,
} from "../providers/availability";
import { getSafetyPause } from "../repositories/hardening";
import { markBlockedSources } from "../repositories/market-data";
import type { CollectionTarget } from "../services/market-collector";
import { collectTickers } from "../services/market-collector";
import { JobRunModel } from "../endpoints/models/base";
import { DEFAULT_CIRCUIT_OPTIONS } from "../hardening/circuit-breaker";
import {
  createHardeningService,
  SafetyPauseError,
  type HardeningService,
} from "../services/hardening-service";

export const MARKET_JOB = "market-ticker-collection";
/** 系统级熔断键：全源失败一次即打开，避免每 5 分钟重复空转。 */
export const MARKET_GLOBAL_CIRCUIT_KEY = "market-collection";
const SOURCE_CIRCUIT_PREFIX = "provider:";

/**
 * 默认采集目标（策略 A，2026-12-23）：仅保留边缘实测可用的 DEX Screener。
 * 其余 4 个源因 Cloudflare 出口 IP 被封锁或免费额度不足而收敛，状态如实标 down。
 * 策略 C 实测通过后，只需调整 providers/availability.ts 即可恢复。
 */
export const DEFAULT_TARGETS: CollectionTarget[] = activeCollectionTargets();

interface JobRunRecord {
  id: string;
  status: "success" | "failed" | "skipped";
  startedAt: number;
  finishedAt: number;
  errorCode: string | null;
  errorMessage: string | null;
  succeeded: number;
  failed: number;
  skipped: number;
  targets: number;
}

async function writeJobRun(db: D1Database, run: JobRunRecord): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ${JobRunModel.tableName}
       (id, job_name, trigger_type, status, started_at, finished_at, duration_ms, error_code, error_message, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      run.id,
      MARKET_JOB,
      "cron",
      run.status,
      run.startedAt,
      run.finishedAt,
      Math.max(0, run.finishedAt - run.startedAt),
      run.errorCode,
      run.errorMessage,
      JSON.stringify({
        mode: run.targets === 0 ? "EGRESS_ONLY" : "EDGE_COLLECTION",
        succeeded: run.succeeded,
        failed: run.failed,
        skipped: run.skipped,
        targets: run.targets,
      }),
    )
    .run();
}

/**
 * 市场数据 Cron（v0.9.0 加固）：
 * - 入口受安全暂停门禁；暂停时跳过并写 job_runs=skipped，不抛异常（避免 Cron 500）。
 * - 按源熔断门禁：OPEN 的目标本轮跳过；全源失败打开系统级熔断并触发全局安全暂停。
 * - 单源失败隔离；错误码脱敏，不写堆栈；运行结束受控返回。
 */
export async function runMarketCollection(
  db: D1Database,
  fetchImpl: typeof fetch,
  now = Date.now(),
  targets: CollectionTarget[] = DEFAULT_TARGETS,
  hardening?: HardeningService,
  egressEnabled = EGRESS_COLLECTION_ENABLED,
): Promise<void> {
  const id = crypto.randomUUID();
  const startedAt = now;
  const run: JobRunRecord = {
    id,
    status: "success",
    startedAt,
    finishedAt: startedAt,
    errorCode: null,
    errorMessage: null,
    succeeded: 0,
    failed: 0,
    skipped: 0,
    targets: targets.length,
  };

  // 系统级熔断：阈值 1（全源失败一次即打开）；按源熔断沿用默认阈值 3。
  const globalHardening = createHardeningService({
    db,
    now: () => now,
    circuitOptions: { ...DEFAULT_CIRCUIT_OPTIONS, failureThreshold: 1 },
  });
  const sourceHardening = hardening ?? createHardeningService({ db, now: () => now });

  try {
    const pause = await getSafetyPause(db, now);
    const circuitPause =
      pause.active && pause.reason === `CIRCUIT_OPEN:${MARKET_GLOBAL_CIRCUIT_KEY}`;

    // 人工暂停、状态不可用等暂停原因一律严格跳过。
    if (!circuitPause) {
      try {
        await sourceHardening.assertTaskAllowed("COLLECTION");
      } catch (err) {
        if (err instanceof SafetyPauseError) {
          run.status = "skipped";
          run.errorCode = "SAFETY_PAUSE";
          run.errorMessage = "Task skipped by safety pause";
          run.skipped = targets.length;
          return;
        }
        throw err;
      }
    }

    // 由本熔断触发的暂停：冷却期内仍按 SAFETY_PAUSE 跳过（零外部调用），
    // 冷却到期时 checkCircuit 切 HALF_OPEN 并放行一次恢复探针，
    // 避免「全源失败 → 全局暂停 → 采集跳过 → 永不探针」的自锁。
    const globalGate = await globalHardening.checkCircuit(MARKET_GLOBAL_CIRCUIT_KEY);
    if (!globalGate.allowed) {
      run.status = "skipped";
      run.errorCode = circuitPause ? "SAFETY_PAUSE" : "CIRCUIT_OPEN";
      run.errorMessage = circuitPause ? "Task skipped by safety pause" : "Collection circuit open";
      run.skipped = targets.length;
      return;
    }

    // 策略 A（回退模式）：把边缘不可用的源如实标为 down。
    // 策略 C 启用时由 Actions 回推决定这些源的状态，避免状态抖动。
    if (!EGRESS_COLLECTION_ENABLED) {
      try {
        await markBlockedSources(db, blockedSources(), startedAt);
      } catch {
        // 状态同步失败不阻断采集；下一轮重试。
      }
    }

    const allowedTargets: CollectionTarget[] = [];
    for (const target of targets) {
      const decision = await sourceHardening.checkCircuit(
        `${SOURCE_CIRCUIT_PREFIX}${target.source}`,
      );
      if (decision.allowed) allowedTargets.push(target);
      else run.skipped += 1;
    }

    const results = await collectTickers({
      db,
      fetch: fetchImpl,
      now: () => now,
      targets: allowedTargets,
    });
    run.succeeded = results.filter((r) => r.ok).length;
    run.failed = results.length - run.succeeded;

    for (const result of results) {
      const key = `${SOURCE_CIRCUIT_PREFIX}${result.source}`;
      if (result.ok) await sourceHardening.recordCircuitSuccess(key);
      else await sourceHardening.recordCircuitFailure(key, result.errorCode ?? "UNKNOWN");
    }

    if (run.succeeded === 0 && allowedTargets.length > 0) {
      run.status = "failed";
      run.errorCode = "ALL_SOURCES_FAILED";
      run.errorMessage = "All provider ticker fetches failed";
      // 策略 A 阈值 1：打开熔断 → CIRCUIT_OPEN 事件 + 全局安全暂停。
      // 策略 C 下权威数据链由 Actions 出口回推判定，边缘单源偶发限流不再误开全局熔断。
      if (!egressEnabled) {
        await globalHardening.recordCircuitFailure(MARKET_GLOBAL_CIRCUIT_KEY, "ALL_SOURCES_FAILED");
      }
    } else if (run.succeeded > 0) {
      // 恢复后关闭系统级熔断并解除对应安全暂停。
      await globalHardening.recordCircuitSuccess(MARKET_GLOBAL_CIRCUIT_KEY);
    }
  } catch (err) {
    run.status = "failed";
    run.errorCode = "COLLECTION_ERROR";
    run.errorMessage = `Collection failed (${err instanceof Error ? err.constructor.name : "NonError"})`;
  } finally {
    run.finishedAt = Date.now();
    try {
      await writeJobRun(db, run);
    } catch {
      // 审计写入失败不向 Cron 抛出，避免 500；/health 会据 D1 状态降级。
    }
  }
}
