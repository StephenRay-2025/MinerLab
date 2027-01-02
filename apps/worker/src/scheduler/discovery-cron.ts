import type { DiscoveryCandidate } from "@memelab/contracts";
import { discoverCexPairs } from "../discovery/cex-source";
import { discoverViaDexScreener, discoverViaGeckoTerminal } from "../discovery/aggregator-source";
import { discoverSolanaTokens } from "../discovery/solana-source";
import { JobRunModel } from "../endpoints/models/base";
import { getCursor } from "../repositories/discovery";
import { commitCursor, processDiscoveryCandidates } from "../services/discovery-service";
import { loadTickerFallbackCandidates } from "../discovery/ticker-fallback";

export const DISCOVERY_JOB = "token-pool-discovery";

/** 发现 Cron：多源候选 -> 去重建模 -> 游标推进。单源失败隔离，不写堆栈。 */
export async function runDiscovery(
  db: D1Database,
  fetchImpl: typeof fetch,
  now = Date.now(),
): Promise<void> {
  const id = crypto.randomUUID();
  const startedAt = now;
  let status = "success";
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  const sourceStats: Record<string, number> = {};

  try {
    const req = { fetch: fetchImpl, now: () => now };
    const allCandidates: DiscoveryCandidate[] = [];

    // CEX 现货发现
    try {
      const cex = await discoverCexPairs(req);
      allCandidates.push(...cex);
      sourceStats.cex = cex.length;
    } catch {
      sourceStats.cex = 0;
    }

    // 第三方聚合发现
    try {
      const gecko = await discoverViaGeckoTerminal(req);
      allCandidates.push(...gecko);
      sourceStats.geckoterminal = gecko.length;
    } catch {
      sourceStats.geckoterminal = 0;
    }
    try {
      const dex = await discoverViaDexScreener(req);
      allCandidates.push(...dex);
      sourceStats.dex_screener = dex.length;
    } catch {
      sourceStats.dex_screener = 0;
    }

    // 链上发现（带 slot 游标）
    try {
      const cursor = await getCursor(db, "solana_rpc");
      const fromSlot = cursor?.cursor_type === "slot" ? Number(cursor.cursor_value) : undefined;
      const chain = await discoverSolanaTokens({
        ...req,
        fromSlot: Number.isFinite(fromSlot) ? fromSlot : undefined,
      });
      allCandidates.push(...chain.candidates);
      sourceStats.solana_rpc = chain.candidates.length;
      if (chain.slot != null) {
        await commitCursor(db, "solana_rpc", "slot", chain.slot, now);
      }
    } catch {
      sourceStats.solana_rpc = 0;
    }

    if (allCandidates.length === 0) {
      const fallback = await loadTickerFallbackCandidates(db);
      allCandidates.push(...fallback);
      sourceStats.ticker_fallback = fallback.length;
    }
    if (allCandidates.length === 0) {
      status = "failed";
      errorCode = "NO_CANDIDATES";
      errorMessage = "All discovery sources and ticker fallback returned no candidates";
    } else {
      await processDiscoveryCandidates(allCandidates, { db, now: () => now, provenance: "live" });
    }
  } catch (err) {
    status = "failed";
    errorCode = "DISCOVERY_ERROR";
    errorMessage = `Discovery failed (${err instanceof Error ? err.constructor.name : "NonError"})`;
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
      DISCOVERY_JOB,
      "cron",
      status,
      startedAt,
      finishedAt,
      finishedAt - startedAt,
      errorCode,
      errorMessage,
      JSON.stringify(sourceStats),
    )
    .run();
}
