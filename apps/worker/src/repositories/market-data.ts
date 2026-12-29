import {
  SOURCE_ASSET_CLASS,
  type AssetClass,
  type SourceId,
  type Ticker,
} from "@memelab/contracts";

export interface ProviderCallRecord {
  id: string;
  source: string;
  assetClass?: AssetClass;
  method: string;
  symbol: string | null;
  cost: number;
  status: "success" | "failed";
  errorCode: string | null;
  durationMs: number;
  observedAt: number;
}

/** 写一条统一 Ticker（追加式，不覆盖历史）。 */
export async function insertTicker(
  db: D1Database,
  ticker: Ticker,
  observedAt: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO market_ticker
       (id, symbol, source, asset_class, timestamp, open, high, low, close, last, volume, quote_volume, bid, ask, quality, raw, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      ticker.symbol,
      ticker.source,
      ticker.assetClass ?? SOURCE_ASSET_CLASS[ticker.source],
      ticker.timestamp,
      ticker.open,
      ticker.high,
      ticker.low,
      ticker.close,
      ticker.last,
      ticker.volume,
      ticker.quoteVolume,
      ticker.bid,
      ticker.ask,
      ticker.quality,
      ticker.raw,
      observedAt,
    )
    .run();
}

export async function insertProviderCall(
  db: D1Database,
  record: ProviderCallRecord,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO provider_call_log
       (id, source, asset_class, method, symbol, cost, status, error_code, duration_ms, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      record.id,
      record.source,
      record.assetClass ?? SOURCE_ASSET_CLASS[record.source as SourceId] ?? "crypto_spot",
      record.method,
      record.symbol,
      record.cost,
      record.status,
      record.errorCode,
      record.durationMs,
      record.observedAt,
    )
    .run();
}

/**
 * 同步策略 A 下已被上游封锁的数据源状态：写 down 与稳定错误码，
 * 不更新 last_success_at，绝不伪装为已连接或健康。
 */
export async function markBlockedSources(
  db: D1Database,
  sources: ReadonlyArray<{ source: SourceId; reasonCode: string }>,
  now: number,
): Promise<void> {
  for (const item of sources) {
    await db
      .prepare(
        `UPDATE source_status
         SET status = 'down',
             last_checked_at = ?,
             last_error_code = ?,
             updated_at = ?
         WHERE source_id = ?`,
      )
      .bind(now, item.reasonCode, now, item.source)
      .run();
  }
}

/** 依据最近 N 次调用的健康度升级 source_status，不伪装为已连接。 */
export async function updateSourceHealth(
  db: D1Database,
  source: SourceId,
  ok: boolean,
  errorCode: string | null,
  now: number,
): Promise<void> {
  const status = ok ? "healthy" : "down";
  await db
    .prepare(
      `UPDATE source_status
       SET status = ?,
           last_checked_at = ?,
           last_success_at = CASE WHEN ? = 1 THEN ? ELSE last_success_at END,
           last_error_code = ?,
           updated_at = ?
       WHERE source_id = ?`,
    )
    .bind(status, now, ok ? 1 : 0, now, errorCode, now, source)
    .run();
}

export async function getLatestTicker(
  db: D1Database,
  symbol: string,
  source: SourceId,
): Promise<Ticker | null> {
  const row = await db
    .prepare(
      `SELECT symbol, source, asset_class, timestamp, open, high, low, close, last, volume, quote_volume,
              bid, ask, quality, raw
       FROM market_ticker WHERE symbol = ? AND source = ? ORDER BY observed_at DESC LIMIT 1`,
    )
    .bind(symbol, source)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    symbol: String(row.symbol),
    source: row.source as SourceId,
    timestamp: Number(row.timestamp),
    open: row.open == null ? null : Number(row.open),
    high: row.high == null ? null : Number(row.high),
    low: row.low == null ? null : Number(row.low),
    close: row.close == null ? null : Number(row.close),
    last: Number(row.last),
    volume: row.volume == null ? null : Number(row.volume),
    quoteVolume: row.quote_volume == null ? null : Number(row.quote_volume),
    bid: row.bid == null ? null : Number(row.bid),
    ask: row.ask == null ? null : Number(row.ask),
    quality: row.quality as Ticker["quality"],
    raw: row.raw == null ? null : String(row.raw),
    assetClass: (row.asset_class as AssetClass | null) ?? undefined,
  };
}
