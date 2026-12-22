import {
  REAPER_MIN_LIQUIDITY_USD,
  selectPrimaryPool,
  type DiscoveryCandidate,
  type Pool,
  type Provenance,
  type Token,
} from "@memelab/contracts";
import {
  appendLifecycleEvent,
  advanceCursor,
  clearPrimaryFlags,
  getPoolsForToken,
  linkTokenPool,
  makeLifecycleEvent,
  reapLowLiquidityPools,
  upsertPool,
  upsertToken,
} from "../repositories/discovery";

export interface DiscoveryServiceOptions {
  db: D1Database;
  now: () => number;
  provenance?: Provenance;
  /** 是否执行 Reaper（默认 true）。 */
  reap?: boolean;
  minLiquidityUsd?: number;
}

export interface DiscoveryResult {
  processed: number;
  tokensNew: number;
  poolsNew: number;
  duplicates: number;
  archived: number;
  cursorAdvanced: boolean;
}

/** 由候选构造稳定的 token_id：Solana 用 mint，CEX 用 scope:symbol。 */
export function tokenIdFor(candidate: DiscoveryCandidate): string {
  return candidate.scope === "solana" && candidate.mint
    ? `solana:${candidate.mint}`
    : `cex:${candidate.symbol.toUpperCase()}`;
}

/** 由候选构造稳定的 pool_id：地址 + dex。 */
export function poolIdFor(candidate: DiscoveryCandidate): string {
  const address =
    candidate.pool?.address ?? `${candidate.symbol}:${candidate.pool?.quote_symbol ?? "USDT"}`;
  return `${address}@${candidate.pool?.dex ?? "unknown"}`;
}

/**
 * 发现编排（D005-D007 / ADR-0002）：
 * - 地址唯一键去重，重复发现不产生重复实体；
 * - provenance 区分 live/backfill；状态变化写生命周期事件；
 * - 一币多池关联并选主池；游标仅在前进时推进；Reaper 归档低流动性池。
 * - 不依赖 Hono Context，可在 Cron 与测试中直接调用。
 */
export async function processDiscoveryCandidates(
  candidates: DiscoveryCandidate[],
  options: DiscoveryServiceOptions,
): Promise<DiscoveryResult> {
  const { db, now } = options;
  const provenance = options.provenance ?? "live";
  const seenTokens = new Set<string>();
  const seenPools = new Set<string>();
  const result: DiscoveryResult = {
    processed: 0,
    tokensNew: 0,
    poolsNew: 0,
    duplicates: 0,
    archived: 0,
    cursorAdvanced: false,
  };

  for (const candidate of candidates) {
    const tokenId = tokenIdFor(candidate);
    const poolId = candidate.pool ? poolIdFor(candidate) : null;
    const ts = now();

    // 地址唯一键去重：仅当 token 与其 pool 都已处理过才视为重复。
    // 同一 token 可关联多个不同 pool，不能因 token 见过就跳过整个候选。
    const tokenSeen = seenTokens.has(tokenId);
    const poolSeen = poolId != null && seenPools.has(poolId);
    if (tokenSeen && (!poolId || poolSeen)) {
      result.duplicates += 1;
      continue;
    }

    if (!tokenSeen) {
      seenTokens.add(tokenId);
      const token: Token = {
        token_id: tokenId,
        scope: candidate.scope,
        symbol: candidate.symbol,
        name: candidate.name,
        mint: candidate.mint,
        decimals: candidate.decimals,
        source: candidate.source,
        provenance,
        status: "ACTIVE",
        first_seen_at: ts,
        last_seen_at: ts,
        metadata_json: null,
      };
      const tokenResult = await upsertToken(db, token);
      if (tokenResult.isNew) {
        result.tokensNew += 1;
        await appendLifecycleEvent(
          db,
          makeLifecycleEvent("token", tokenId, "DISCOVERED", null, ts),
        );
      } else if (tokenResult.changed) {
        await appendLifecycleEvent(db, makeLifecycleEvent("token", tokenId, "UPDATED", null, ts));
      }
    }

    if (!candidate.pool || poolId == null) {
      result.processed += 1;
      continue;
    }

    if (poolSeen) {
      result.processed += 1;
      continue;
    }
    seenPools.add(poolId);

    const pool: Pool = {
      pool_id: poolId,
      scope: candidate.scope,
      address: candidate.pool.address,
      dex: candidate.pool.dex,
      program_id: candidate.pool.program_id,
      base_token_id: tokenId,
      quote_token_id: `quote:${candidate.pool.quote_symbol}`,
      liquidity_usd: candidate.pool.liquidity_usd,
      source: candidate.source,
      provenance,
      status: "ACTIVE",
      first_seen_at: ts,
      last_seen_at: ts,
      metadata_json: null,
    };
    const poolResult = await upsertPool(db, pool);
    if (poolResult.isNew) {
      result.poolsNew += 1;
      await appendLifecycleEvent(db, makeLifecycleEvent("pool", poolId, "DISCOVERED", null, ts));
    } else if (poolResult.changed) {
      await appendLifecycleEvent(db, makeLifecycleEvent("pool", poolId, "UPDATED", null, ts));
    }

    // 一币多池：先确保当前池已关联，再基于完整池列表重算主池（流动性最高者）。
    await linkTokenPool(db, {
      token_id: tokenId,
      pool_id: poolId,
      is_primary: false,
      linked_at: ts,
    });
    const pools = await getPoolsForToken(db, tokenId);
    const primary = selectPrimaryPool(pools);
    await clearPrimaryFlags(db, tokenId);
    if (primary) {
      await linkTokenPool(db, {
        token_id: tokenId,
        pool_id: primary.pool_id,
        is_primary: true,
        linked_at: ts,
      });
    }

    result.processed += 1;
  }

  if (options.reap !== false) {
    result.archived = await reapLowLiquidityPools(
      db,
      options.minLiquidityUsd ?? REAPER_MIN_LIQUIDITY_USD,
      now(),
    );
  }

  return result;
}

/** 推进游标（仅在前进时写入）。 */
export async function commitCursor(
  db: D1Database,
  source: string,
  cursorType: "slot" | "offset",
  value: number,
  now: number,
): Promise<boolean> {
  return advanceCursor(db, {
    source,
    cursor_type: cursorType,
    cursor_value: String(value),
    updated_at: now,
  });
}
