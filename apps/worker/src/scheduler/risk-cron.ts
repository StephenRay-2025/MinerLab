import { JobRunModel } from "../endpoints/models/base";
import type { RiskTarget } from "../services/risk-service";
import { evaluateRisks } from "../services/risk-service";

export const RISK_JOB = "risk-evaluation";

/** 单次最多评估的实体数，控制 RPC 调用量与免费额度。 */
export const RISK_BATCH_LIMIT = 5;

/**
 * 从发现的 token 中取有限批次构造风险目标。
 * 只读 ACTIVE 实体；CEX 用 symbol，Solana 用 mint；附带已知流动性。
 */
export async function buildRiskTargets(
  db: D1Database,
  limit = RISK_BATCH_LIMIT,
): Promise<RiskTarget[]> {
  const rows = await db
    .prepare(
      `SELECT t.scope, t.symbol, t.mint,
              (SELECT p.liquidity_usd FROM pool p
               JOIN token_pool tp ON tp.pool_id = p.pool_id
               WHERE tp.token_id = t.token_id AND tp.is_primary = 1 LIMIT 1) AS liquidity_usd
       FROM token t WHERE t.status = 'ACTIVE' ORDER BY t.last_seen_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<{ scope: string; symbol: string; mint: string | null; liquidity_usd: number | null }>();

  return (rows.results ?? []).map((row) =>
    row.scope === "solana" && row.mint
      ? { scope: "solana", mint: row.mint, liquidityUsd: row.liquidity_usd }
      : { scope: "cex", base: row.symbol, quote: "USDT" },
  );
}

/** 风险 Cron：批量评估发现实体，写 job_runs；单实体失败隔离。 */
export async function runRiskEvaluation(
  db: D1Database,
  fetchImpl: typeof fetch,
  now = Date.now(),
): Promise<void> {
  const id = crypto.randomUUID();
  const startedAt = now;
  let status = "success";
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  let evaluated = 0;
  let failed = 0;

  try {
    const targets = await buildRiskTargets(db);
    if (targets.length === 0) {
      errorCode = "NO_TARGETS";
      errorMessage = "No active tokens available for risk evaluation";
    } else {
      const results = await evaluateRisks(targets, { db, fetch: fetchImpl, now: () => now });
      evaluated = results.filter((r) => r.evaluation != null).length;
      failed = results.length - evaluated;
      if (evaluated === 0) {
        status = "failed";
        errorCode = "ALL_EVALUATIONS_FAILED";
        errorMessage = "All risk evaluations failed";
      }
    }
  } catch (err) {
    status = "failed";
    errorCode = "RISK_CRON_ERROR";
    errorMessage = `Risk evaluation failed (${err instanceof Error ? err.constructor.name : "NonError"})`;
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
      RISK_JOB,
      "cron",
      status,
      startedAt,
      finishedAt,
      finishedAt - startedAt,
      errorCode,
      errorMessage,
      JSON.stringify({ evaluated, failed, limit: RISK_BATCH_LIMIT }),
    )
    .run();
}
