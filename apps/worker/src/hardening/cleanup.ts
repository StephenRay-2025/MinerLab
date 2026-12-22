import type { IncidentRecord } from "@memelab/contracts";

/**
 * H004：按保留窗口清理旧数据。先 dry-run 统计，再分批删除；
 * 表名/列名全部来自白名单，不接受外部传入的 SQL 片段。
 */

export interface CleanupTarget {
  table: "provider_call_log" | "resource_usage_sample" | "job_runs" | "incident_log";
  column: string;
  idColumn: string;
}

export const CLEANUP_TARGETS: readonly CleanupTarget[] = [
  { table: "provider_call_log", column: "observed_at", idColumn: "id" },
  { table: "resource_usage_sample", column: "recorded_at", idColumn: "id" },
  { table: "job_runs", column: "started_at", idColumn: "id" },
  { table: "incident_log", column: "created_at", idColumn: "id" },
];

export interface CleanupPlanItem {
  table: CleanupTarget["table"];
  column: string;
  cutoff: number;
  limit: number;
}

export interface CleanupResult {
  table: CleanupTarget["table"];
  cutoff: number;
  matched: number;
  deleted: number;
  batches: number;
}

export interface CleanupOptions {
  now: number;
  retentionMs: number;
  batchLimit?: number;
}

/** 纯函数：生成清理计划；安全暂停事件永不进入清理范围。 */
export function buildCleanupPlan(options: CleanupOptions): CleanupPlanItem[] {
  if (!Number.isFinite(options.retentionMs) || options.retentionMs <= 0) {
    throw new RangeError("retentionMs must be a positive finite number");
  }
  const limit = Math.min(1000, Math.max(1, Math.floor(options.batchLimit ?? 200)));
  const cutoff = options.now - options.retentionMs;
  return CLEANUP_TARGETS.map((target) => ({
    table: target.table,
    column: target.column,
    cutoff,
    limit,
  }));
}

export function chunkIds(ids: string[], size: number): string[][] {
  const width = Math.max(1, Math.floor(size));
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += width) chunks.push(ids.slice(i, i + width));
  return chunks;
}

function whereSql(target: CleanupTarget): string {
  // 安全暂停/恢复事件是状态来源，清理会改变系统行为，故永久保留。
  return target.table === "incident_log"
    ? `${target.column} < ? AND kind NOT IN ('PAUSE','RESUME')`
    : `${target.column} < ?`;
}

/** dry-run：只统计将命中的行数，不修改数据。 */
export async function inspectCleanup(
  db: D1Database,
  options: CleanupOptions,
): Promise<CleanupResult[]> {
  const plan = buildCleanupPlan(options);
  const results: CleanupResult[] = [];
  for (const item of plan) {
    const target = CLEANUP_TARGETS.find((t) => t.table === item.table);
    if (!target) continue;
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM ${target.table} WHERE ${whereSql(target)}`)
      .bind(item.cutoff)
      .first<{ n: number }>();
    results.push({
      table: item.table,
      cutoff: item.cutoff,
      matched: Number(row?.n ?? 0),
      deleted: 0,
      batches: 0,
    });
  }
  return results;
}

/** 实际清理：分批选择主键再删除，避免 D1 对 DELETE LIMIT 的兼容差异。 */
export async function runCleanup(
  db: D1Database,
  options: CleanupOptions,
): Promise<CleanupResult[]> {
  const plan = buildCleanupPlan(options);
  const results: CleanupResult[] = [];
  for (const item of plan) {
    const target = CLEANUP_TARGETS.find((t) => t.table === item.table);
    if (!target) continue;
    let matched = 0;
    let deleted = 0;
    let batches = 0;
    for (;;) {
      const rows = await db
        .prepare(
          `SELECT ${target.idColumn} AS id FROM ${target.table}
           WHERE ${whereSql(target)} ORDER BY ${target.column} ASC LIMIT ?`,
        )
        .bind(item.cutoff, item.limit)
        .all<{ id: string }>();
      const ids = (rows.results ?? []).map((r) => String(r.id));
      if (ids.length === 0) break;
      matched += ids.length;
      for (const chunk of chunkIds(ids, item.limit)) {
        const placeholders = chunk.map(() => "?").join(",");
        const res = await db
          .prepare(`DELETE FROM ${target.table} WHERE ${target.idColumn} IN (${placeholders})`)
          .bind(...chunk)
          .run();
        deleted += Number(res.meta?.changes ?? chunk.length);
        batches += 1;
      }
      if (ids.length < item.limit) break;
    }
    results.push({ table: item.table, cutoff: item.cutoff, matched, deleted, batches });
  }
  return results;
}

/** 仅用于类型推导：清理事件结果保持稳定结构。 */
export type CleanupIncident = Pick<IncidentRecord, "id" | "createdAt">;
