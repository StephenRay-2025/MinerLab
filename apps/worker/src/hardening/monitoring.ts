import type { IncidentRecord, IncidentSeverity, ResourceUsageSample } from "@memelab/contracts";

/**
 * H006：资源采样与事件记录。
 * 所有落入 D1 的文案先脱敏，避免堆栈/密钥/上游响应体进入持久化日志。
 */

export function sanitizeMessage(input: string, maxLength = 200): string {
  return String(input ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/sk-[A-Za-z0-9_-]{4,}/gi, "[redacted]")
    .replace(/(api[_-]?key|private[_-]?key|secret)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .replace(/\b[0-9a-f]{24,}\b/gi, "[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, maxLength);
}

export interface IncidentInput {
  kind: IncidentRecord["kind"];
  severity: IncidentSeverity;
  source: string;
  message: string;
  details?: string | null;
  now?: number;
  id?: string;
}

export function makeIncident(input: IncidentInput): IncidentRecord {
  return {
    id: input.id ?? crypto.randomUUID(),
    kind: input.kind,
    severity: input.severity,
    source: sanitizeMessage(input.source, 80),
    message: sanitizeMessage(input.message),
    details: input.details == null ? null : sanitizeMessage(input.details),
    createdAt: input.now ?? Date.now(),
  };
}

export async function recordIncident(
  db: D1Database,
  input: IncidentInput,
): Promise<IncidentRecord> {
  const incident = makeIncident(input);
  await db
    .prepare(
      `INSERT INTO incident_log (id, kind, severity, source, message, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      incident.id,
      incident.kind,
      incident.severity,
      incident.source,
      incident.message,
      incident.details,
      incident.createdAt,
    )
    .run();
  return incident;
}

export interface ResourceSampleInput {
  scope: string;
  taskKey: string;
  durationMs: number;
  d1ReadRows?: number;
  d1WriteRows?: number;
  externalCalls?: number;
  now?: number;
  id?: string;
}

export function makeResourceSample(input: ResourceSampleInput): ResourceUsageSample {
  return {
    id: input.id ?? crypto.randomUUID(),
    scope: sanitizeMessage(input.scope, 80),
    taskKey: sanitizeMessage(input.taskKey, 120),
    durationMs: Math.max(0, Math.floor(input.durationMs)),
    d1ReadRows: Math.max(0, Math.floor(input.d1ReadRows ?? 0)),
    d1WriteRows: Math.max(0, Math.floor(input.d1WriteRows ?? 0)),
    externalCalls: Math.max(0, Math.floor(input.externalCalls ?? 0)),
    recordedAt: input.now ?? Date.now(),
  };
}

export async function recordResourceSample(
  db: D1Database,
  input: ResourceSampleInput,
): Promise<ResourceUsageSample> {
  const sample = makeResourceSample(input);
  await db
    .prepare(
      `INSERT INTO resource_usage_sample
       (id, scope, task_key, duration_ms, d1_read_rows, d1_write_rows, external_calls, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      sample.id,
      sample.scope,
      sample.taskKey,
      sample.durationMs,
      sample.d1ReadRows,
      sample.d1WriteRows,
      sample.externalCalls,
      sample.recordedAt,
    )
    .run();
  return sample;
}

export interface SamplingContext {
  addD1Read(rows: number): void;
  addD1Write(rows: number): void;
  addExternalCall(calls: number): void;
}

/** 包装一次任务执行：无论成功失败都写入一条耗时与计数样本。 */
export async function withResourceSampling<T>(
  db: D1Database,
  options: {
    scope: string;
    taskKey: string;
    now?: () => number;
    onError?: (message: string) => Promise<void>;
  },
  task: (ctx: SamplingContext) => Promise<T>,
): Promise<T> {
  const clock = options.now ?? Date.now;
  const startedAt = clock();
  const counters = { d1ReadRows: 0, d1WriteRows: 0, externalCalls: 0 };
  const ctx: SamplingContext = {
    addD1Read: (rows) => {
      counters.d1ReadRows += Math.max(0, rows);
    },
    addD1Write: (rows) => {
      counters.d1WriteRows += Math.max(0, rows);
    },
    addExternalCall: (calls) => {
      counters.externalCalls += Math.max(0, calls);
    },
  };
  try {
    return await task(ctx);
  } catch (err) {
    if (options.onError) {
      await options.onError(sanitizeMessage(err instanceof Error ? err.message : String(err)));
    }
    throw err;
  } finally {
    await recordResourceSample(db, {
      scope: options.scope,
      taskKey: options.taskKey,
      durationMs: clock() - startedAt,
      ...counters,
      now: clock(),
    });
  }
}
