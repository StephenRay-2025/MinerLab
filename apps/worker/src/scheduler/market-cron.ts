import type { CollectionTarget } from "../services/market-collector";
import { collectTickers } from "../services/market-collector";
import { JobRunModel } from "../endpoints/models/base";

export const MARKET_JOB = "market-ticker-collection";

/**
 * 默认采集目标（v0.2.0）：CEX 两个主流交易对 + 聚合/solana 各一个示例。
 * 生产可通过环境变量覆盖；此处仅提供保守默认值，避免高频调用。
 * 注意：Solana RPC 的 symbol 必须是 mint 地址（此处用 SOL wrapped mint）。
 */
export const DEFAULT_TARGETS: CollectionTarget[] = [
  { source: "binance", symbol: "BTC/USDT" },
  { source: "binance", symbol: "ETH/USDT" },
  { source: "bitget", symbol: "BTC/USDT" },
  { source: "dex_screener", symbol: "SOL" },
  { source: "geckoterminal", symbol: "SOL" },
  { source: "solana_rpc", symbol: "So11111111111111111111111111111111111111112" },
];

/**
 * 市场数据 Cron：批量采集行情并写库，记录 job_runs。
 * 单任务失败不影响其他源；异常被捕获为脱敏摘要，不写堆栈。
 */
export async function runMarketCollection(
  db: D1Database,
  fetchImpl: typeof fetch,
  now = Date.now(),
  targets: CollectionTarget[] = DEFAULT_TARGETS,
): Promise<void> {
  const id = crypto.randomUUID();
  const startedAt = now;
  let status = "success";
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  let succeeded = 0;
  let failed = 0;

  try {
    const results = await collectTickers({ db, fetch: fetchImpl, now: () => now, targets });
    succeeded = results.filter((r) => r.ok).length;
    failed = results.length - succeeded;
    if (succeeded === 0 && results.length > 0) {
      status = "failed";
      errorCode = "ALL_SOURCES_FAILED";
      errorMessage = "All provider ticker fetches failed";
    }
  } catch (err) {
    status = "failed";
    errorCode = "COLLECTION_ERROR";
    errorMessage = `Collection failed (${err instanceof Error ? err.constructor.name : "NonError"})`;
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
      MARKET_JOB,
      "cron",
      status,
      startedAt,
      finishedAt,
      finishedAt - startedAt,
      errorCode,
      errorMessage,
      JSON.stringify({ succeeded, failed, targets: targets.length }),
    )
    .run();
}
