import type {
  DiscoveryCursor,
  LifecycleEvent,
  LifecycleEventType,
  Pool,
  Token,
  TokenPool,
} from "@memelab/contracts";

/** discovery 仓储层：集中 D1 读写，服务层不直接拼 SQL。 */

export interface DiscoveredEntity<T> {
  entity: T;
  isNew: boolean;
  changed: boolean;
}

/** 按 token_id 幂等 upsert；返回是否新增与是否发生字段变化。 */
export async function upsertToken(db: D1Database, token: Token): Promise<DiscoveredEntity<Token>> {
  const existing = await db
    .prepare("SELECT * FROM token WHERE token_id = ?")
    .bind(token.token_id)
    .first<Record<string, unknown>>();

  if (!existing) {
    await db
      .prepare(
        `INSERT INTO token
         (token_id, scope, symbol, name, mint, decimals, source, provenance, status,
          first_seen_at, last_seen_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        token.token_id,
        token.scope,
        token.symbol,
        token.name,
        token.mint,
        token.decimals,
        token.source,
        token.provenance,
        token.status,
        token.first_seen_at,
        token.last_seen_at,
        token.metadata_json,
      )
      .run();
    return { entity: token, isNew: true, changed: true };
  }

  const changed =
    existing.symbol !== token.symbol ||
    existing.name !== token.name ||
    existing.status !== token.status;
  await db
    .prepare(
      `UPDATE token SET symbol = ?, name = ?, status = ?, last_seen_at = ?, source = ?, provenance = ?
       WHERE token_id = ?`,
    )
    .bind(
      token.symbol,
      token.name,
      token.status,
      token.last_seen_at,
      token.source,
      token.provenance,
      token.token_id,
    )
    .run();
  return { entity: token, isNew: false, changed };
}

/** 按 pool_id 幂等 upsert。 */
export async function upsertPool(db: D1Database, pool: Pool): Promise<DiscoveredEntity<Pool>> {
  const existing = await db
    .prepare("SELECT * FROM pool WHERE pool_id = ?")
    .bind(pool.pool_id)
    .first<Record<string, unknown>>();

  if (!existing) {
    await db
      .prepare(
        `INSERT INTO pool
         (pool_id, scope, address, dex, program_id, base_token_id, quote_token_id, liquidity_usd,
          source, provenance, status, first_seen_at, last_seen_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        pool.pool_id,
        pool.scope,
        pool.address,
        pool.dex,
        pool.program_id,
        pool.base_token_id,
        pool.quote_token_id,
        pool.liquidity_usd,
        pool.source,
        pool.provenance,
        pool.status,
        pool.first_seen_at,
        pool.last_seen_at,
        pool.metadata_json,
      )
      .run();
    return { entity: pool, isNew: true, changed: true };
  }

  const changed = existing.liquidity_usd !== pool.liquidity_usd || existing.status !== pool.status;
  await db
    .prepare(
      `UPDATE pool SET liquidity_usd = ?, status = ?, last_seen_at = ?, source = ?, provenance = ?
       WHERE pool_id = ?`,
    )
    .bind(
      pool.liquidity_usd,
      pool.status,
      pool.last_seen_at,
      pool.source,
      pool.provenance,
      pool.pool_id,
    )
    .run();
  return { entity: pool, isNew: false, changed };
}

/** 关联 token 与 pool；重复关联不产生新行。 */
export async function linkTokenPool(db: D1Database, link: TokenPool): Promise<void> {
  await db
    .prepare(
      `INSERT INTO token_pool (token_id, pool_id, is_primary, linked_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(token_id, pool_id) DO UPDATE SET is_primary = excluded.is_primary`,
    )
    .bind(link.token_id, link.pool_id, link.is_primary ? 1 : 0, link.linked_at)
    .run();
}

/** 清除某 token 的所有主池标记，随后由调用方重设。 */
export async function clearPrimaryFlags(db: D1Database, tokenId: string): Promise<void> {
  await db.prepare("UPDATE token_pool SET is_primary = 0 WHERE token_id = ?").bind(tokenId).run();
}

export async function appendLifecycleEvent(db: D1Database, event: LifecycleEvent): Promise<void> {
  await db
    .prepare(
      `INSERT INTO lifecycle_event (id, entity_type, entity_id, event_type, detail, observed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      event.id,
      event.entity_type,
      event.entity_id,
      event.event_type,
      event.detail,
      event.observed_at,
    )
    .run();
}

export function makeLifecycleEvent(
  entityType: "token" | "pool",
  entityId: string,
  eventType: LifecycleEventType,
  detail: string | null,
  observedAt: number,
): LifecycleEvent {
  return {
    id: crypto.randomUUID(),
    entity_type: entityType,
    entity_id: entityId,
    event_type: eventType,
    detail,
    observed_at: observedAt,
  };
}

export async function getCursor(db: D1Database, source: string): Promise<DiscoveryCursor | null> {
  const row = await db
    .prepare(
      "SELECT source, cursor_type, cursor_value, updated_at FROM discovery_cursor WHERE source = ?",
    )
    .bind(source)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    source: String(row.source),
    cursor_type: row.cursor_type as DiscoveryCursor["cursor_type"],
    cursor_value: String(row.cursor_value),
    updated_at: Number(row.updated_at),
  };
}

/** 仅当新游标更大时推进，避免回退（offset 用数值比较，slot 用数值比较）。 */
export async function advanceCursor(db: D1Database, cursor: DiscoveryCursor): Promise<boolean> {
  const existing = await getCursor(db, cursor.source);
  if (existing) {
    const oldValue = Number(existing.cursor_value);
    const newValue = Number(cursor.cursor_value);
    if (Number.isFinite(oldValue) && Number.isFinite(newValue) && newValue <= oldValue) {
      return false;
    }
  }
  await db
    .prepare(
      `INSERT INTO discovery_cursor (source, cursor_type, cursor_value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(source) DO UPDATE SET cursor_type = excluded.cursor_type,
         cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
    )
    .bind(cursor.source, cursor.cursor_type, cursor.cursor_value, cursor.updated_at)
    .run();
  return true;
}

/** Reaper：将流动性低于阈值且仍在 ACTIVE 的池置 INACTIVE，返回受影响数量。 */
export async function reapLowLiquidityPools(
  db: D1Database,
  threshold: number,
  now: number,
): Promise<number> {
  const rows = await db
    .prepare(
      "SELECT pool_id FROM pool WHERE status = 'ACTIVE' AND (liquidity_usd IS NULL OR liquidity_usd < ?)",
    )
    .bind(threshold)
    .all<{ pool_id: string }>();
  const pools = rows.results ?? [];
  for (const row of pools) {
    await db
      .prepare("UPDATE pool SET status = 'INACTIVE', last_seen_at = ? WHERE pool_id = ?")
      .bind(now, row.pool_id)
      .run();
    await appendLifecycleEvent(
      db,
      makeLifecycleEvent("pool", row.pool_id, "DEACTIVATED", `liquidity below ${threshold}`, now),
    );
  }
  return pools.length;
}

export async function getPoolsForToken(db: D1Database, tokenId: string): Promise<Pool[]> {
  const rows = await db
    .prepare(
      `SELECT p.* FROM pool p JOIN token_pool tp ON tp.pool_id = p.pool_id
       WHERE tp.token_id = ?`,
    )
    .bind(tokenId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    pool_id: String(r.pool_id),
    scope: r.scope as Pool["scope"],
    address: String(r.address),
    dex: String(r.dex),
    program_id: r.program_id == null ? null : String(r.program_id),
    base_token_id: String(r.base_token_id),
    quote_token_id: String(r.quote_token_id),
    liquidity_usd: r.liquidity_usd == null ? null : Number(r.liquidity_usd),
    source: String(r.source),
    provenance: r.provenance as Pool["provenance"],
    status: r.status as Pool["status"],
    first_seen_at: Number(r.first_seen_at),
    last_seen_at: Number(r.last_seen_at),
    metadata_json: r.metadata_json == null ? null : String(r.metadata_json),
  }));
}
