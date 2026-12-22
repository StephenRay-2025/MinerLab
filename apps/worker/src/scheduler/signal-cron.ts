import type { RiskVerdict, Ticker } from "@memelab/contracts";
import { JobRunModel } from "../endpoints/models/base";
import { getLatestTicker } from "../repositories/market-data";
import { runSignalPipeline, type SignalTargets } from "../services/signal-service";

export const SIGNAL_JOB = "signal-shadow-run";

/** 单次最多处理的信号目标数，控制 CPU 与 D1 写入。 */
export const SIGNAL_BATCH_LIMIT = 5;

interface TargetRow {
  token_id: string;
  scope: "cex" | "solana";
  verdict: RiskVerdict;
}

/**
 * 从最近风险结论构造影子信号目标：只取已有风险结论的实体，跳过未评估者。
 * 风险结论关联行情快照（ticker 按 tokenId 的最佳匹配）。
 */
export async function buildSignalTargets(
  db: D1Database,
  limit = SIGNAL_BATCH_LIMIT,
): Promise<SignalTargets[]> {
  const rows = await db
    .prepare(
      `SELECT token_id, scope, verdict FROM risk_evaluation
       WHERE created_at IN (SELECT MAX(created_at) FROM risk_evaluation GROUP BY token_id)
       ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<TargetRow>();

  const targets: SignalTargets[] = [];
  for (const row of rows.results ?? []) {
    // tokenId 形如 cex:BTC/USDT 或 solana:<mint>；解析出 symbol 供 ticker 查询。
    const raw = row.token_id.replace(/^(cex|solana):/, "");
    const source = row.scope === "cex" ? "binance" : "dex_screener";
    let ticker: Ticker | null = null;
    try {
      ticker = await getLatestTicker(db, raw, source);
    } catch {
      ticker = null;
    }
    targets.push({
      tokenId: row.token_id,
      scope: row.scope,
      ticker,
      riskVerdict: row.verdict,
    });
  }
  return targets;
}

/** 影子信号 Cron：批量运行信号流水线，写 job_runs；无交易副作用。 */
export async function runSignalShadow(db: D1Database, now = Date.now()): Promise<void> {
  const id = crypto.randomUUID();
  const startedAt = now;
  let status = "success";
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  let signals = 0;

  try {
    const targets = await buildSignalTargets(db);
    if (targets.length === 0) {
      errorCode = "NO_TARGETS";
      errorMessage = "No risk-evaluated tokens available for signal shadow run";
    } else {
      for (const target of targets) {
        const result = await runSignalPipeline(target, { db, now: () => now });
        signals += result.signals.length;
      }
    }
  } catch (err) {
    status = "failed";
    errorCode = "SIGNAL_CRON_ERROR";
    errorMessage = `Signal shadow run failed (${err instanceof Error ? err.constructor.name : "NonError"})`;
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
      SIGNAL_JOB,
      "cron",
      status,
      startedAt,
      finishedAt,
      finishedAt - startedAt,
      errorCode,
      errorMessage,
      JSON.stringify({ targets: SIGNAL_BATCH_LIMIT, signals }),
    )
    .run();
}
