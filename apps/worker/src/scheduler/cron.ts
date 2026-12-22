import { JobRunModel } from "../endpoints/models/base";

const HEALTH_JOB = "system-health-probe";

/**
 * 低频系统维护任务：只检查内部 D1 依赖并记录执行结果，不调用任何外部市场 API。
 * 每次执行写入一条不可变的 job_runs 记录（追加，不更新），保证可追溯。
 */
export async function runHealthProbe(db: D1Database, now = Date.now()): Promise<void> {
  const id = crypto.randomUUID();
  const startedAt = now;
  let status = "success";
  let errorCode: string | null = null;
  let errorMessage: string | null = null;

  try {
    await db.prepare("SELECT 1 AS ok").first();
  } catch (err) {
    status = "failed";
    errorCode = "D1_UNAVAILABLE";
    // 脱敏摘要：只记录错误类型名与固定文案，绝不写入原始 message/堆栈，
    // 避免交易所密钥、绑定信息或请求体内容进入持久化日志。
    errorMessage = `D1 query failed (${err instanceof Error ? err.constructor.name : "NonError"})`;
  }

  const finishedAt = Date.now();
  await db
    .prepare(
      `INSERT INTO ${JobRunModel.tableName}
       (id, job_name, trigger_type, status, started_at, finished_at, duration_ms, error_code, error_message, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      HEALTH_JOB,
      "cron",
      status,
      startedAt,
      finishedAt,
      finishedAt - startedAt,
      errorCode,
      errorMessage,
      null,
    )
    .run();
}
