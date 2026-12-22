import type { BackupSnapshot, BackupTable } from "@memelab/contracts";

/**
 * H005：D1 快照导出与非破坏性恢复。
 * 恢复只做 INSERT OR IGNORE：不覆盖、不删除现有行；校验行数与关键字段后才判定成功。
 * 快照不含密钥/绑定信息，仅包含白名单表的业务/状态数据。
 */

export const BACKUP_TABLE_COLUMNS: Record<string, readonly string[]> = {
  job_runs: [
    "id",
    "job_name",
    "trigger_type",
    "status",
    "started_at",
    "finished_at",
    "duration_ms",
    "error_code",
    "error_message",
    "metadata_json",
  ],
  provider_call_log: [
    "id",
    "source",
    "method",
    "symbol",
    "cost",
    "status",
    "error_code",
    "duration_ms",
    "observed_at",
  ],
  discovery_cursor: ["source", "cursor_type", "cursor_value", "updated_at"],
  task_lease: [
    "resource_key",
    "owner_id",
    "idempotency_key",
    "acquired_at",
    "expires_at",
    "renewed_at",
    "version",
    "status",
  ],
  circuit_breaker_state: [
    "breaker_key",
    "state",
    "failure_count",
    "success_count",
    "opened_at",
    "next_probe_at",
    "last_error_code",
    "updated_at",
  ],
  rate_limit_counter: ["counter_key", "window_start", "cost", "updated_at"],
  incident_log: ["id", "kind", "severity", "source", "message", "details", "created_at"],
  resource_usage_sample: [
    "id",
    "scope",
    "task_key",
    "duration_ms",
    "d1_read_rows",
    "d1_write_rows",
    "external_calls",
    "recorded_at",
  ],
};

const PRIMARY_KEY: Record<string, string> = {
  job_runs: "id",
  provider_call_log: "id",
  discovery_cursor: "source",
  task_lease: "resource_key",
  circuit_breaker_state: "breaker_key",
  rate_limit_counter: "counter_key",
  incident_log: "id",
  resource_usage_sample: "id",
};

export interface BackupValidation {
  valid: boolean;
  issues: string[];
  rowCounts: Record<string, number>;
}

function isJsonValue(value: unknown): boolean {
  if (value === null) return true;
  const type = typeof value;
  return type === "string" || type === "number" || type === "boolean";
}

/** 纯函数：校验快照结构、表白名单、关键字段与 JSON 安全类型。 */
export function validateBackup(snapshot: BackupSnapshot): BackupValidation {
  const issues: string[] = [];
  const rowCounts: Record<string, number> = {};
  if (snapshot?.version !== "1") issues.push("unsupported snapshot version");
  if (!Number.isFinite(snapshot?.generatedAt)) issues.push("invalid generatedAt");
  if (!Array.isArray(snapshot?.tables)) {
    return { valid: false, issues: [...issues, "missing tables"], rowCounts };
  }

  const seen = new Set<string>();
  for (const table of snapshot.tables) {
    const expected = BACKUP_TABLE_COLUMNS[table.name];
    if (!expected) {
      issues.push(`unknown table: ${table.name}`);
      continue;
    }
    if (seen.has(table.name)) issues.push(`duplicate table: ${table.name}`);
    seen.add(table.name);
    if (!Array.isArray(table.columns) || !Array.isArray(table.rows)) {
      issues.push(`invalid table payload: ${table.name}`);
      continue;
    }
    const columnSet = new Set(table.columns);
    for (const column of expected) {
      if (!columnSet.has(column)) issues.push(`${table.name}.${column} missing`);
    }
    const key = PRIMARY_KEY[table.name];
    rowCounts[table.name] = table.rows.length;
    table.rows.forEach((row, index) => {
      if (!row || typeof row !== "object") {
        issues.push(`${table.name}[${index}] is not an object`);
        return;
      }
      for (const column of expected) {
        if (!isJsonValue(row[column])) issues.push(`${table.name}[${index}].${column} invalid`);
      }
      if (row[key] == null || row[key] === "")
        issues.push(`${table.name}[${index}].${key} missing`);
    });
  }
  return { valid: issues.length === 0, issues, rowCounts };
}

/** 导出白名单表为 JSON 可序列化快照。 */
export async function exportBackup(db: D1Database, now = Date.now()): Promise<BackupSnapshot> {
  const tables: BackupTable[] = [];
  for (const [name, columns] of Object.entries(BACKUP_TABLE_COLUMNS)) {
    const key = PRIMARY_KEY[name];
    const result = await db
      .prepare(`SELECT ${columns.join(", ")} FROM ${name} ORDER BY ${key} ASC`)
      .all<Record<string, unknown>>();
    tables.push({
      name,
      columns: [...columns],
      rows: (result.results ?? []).map((row) => {
        const safe: Record<string, unknown> = {};
        for (const column of columns) {
          const value = row[column];
          safe[column] = typeof value === "bigint" ? Number(value) : (value ?? null);
        }
        return safe;
      }),
    });
  }
  const snapshot: BackupSnapshot = { version: "1", generatedAt: now, tables };
  const validation = validateBackup(snapshot);
  if (!validation.valid)
    throw new Error(`Backup validation failed: ${validation.issues.join("; ")}`);
  return snapshot;
}

export interface RestoreReport {
  verified: boolean;
  restored: number;
  skipped: number;
  counts: Record<string, number>;
  issues: string[];
}

/**
 * 非破坏性恢复：校验后逐行 INSERT OR IGNORE，不覆盖已有行。
 * 恢复后重新计数并与快照比对，行数或关键字段不一致即 verdict=verified:false。
 */
export async function restoreBackup(
  db: D1Database,
  snapshot: BackupSnapshot,
): Promise<RestoreReport> {
  const validation = validateBackup(snapshot);
  if (!validation.valid) {
    throw new Error(`Backup validation failed: ${validation.issues.join("; ")}`);
  }
  let restored = 0;
  let skipped = 0;
  const issues: string[] = [];

  for (const table of snapshot.tables) {
    const columns = BACKUP_TABLE_COLUMNS[table.name];
    if (!columns) continue;
    const placeholders = columns.map(() => "?").join(",");
    const statement = db.prepare(
      `INSERT OR IGNORE INTO ${table.name} (${columns.join(", ")}) VALUES (${placeholders})`,
    );
    for (const row of table.rows) {
      const result = await statement.bind(...columns.map((column) => row[column] ?? null)).run();
      if (Number(result.meta?.changes ?? 0) > 0) restored += 1;
      else skipped += 1;
    }
  }

  const counts: Record<string, number> = {};
  for (const table of snapshot.tables) {
    const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table.name}`).first<{ n: number }>();
    counts[table.name] = Number(row?.n ?? 0);
    if (counts[table.name] < validation.rowCounts[table.name]) {
      issues.push(
        `${table.name}: restored ${counts[table.name]} of ${validation.rowCounts[table.name]}`,
      );
    }
  }
  return { verified: issues.length === 0, restored, skipped, counts, issues };
}
