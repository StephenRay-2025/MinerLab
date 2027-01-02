import type {
  AssetClass,
  PaperBaseline,
  PaperOrderEvent,
  Signal,
  SimOrder,
  SourceId,
  Ticker,
} from "@memelab/contracts";

/** 个人模拟盘仓储层：虚拟资金基线、执行事件、历史 Ticker 与未成交信号。 */

const rowToBaseline = (r: Record<string, unknown>): PaperBaseline => ({
  id: "global",
  accountId: String(r.account_id),
  initialCash: Number(r.initial_cash),
  feeMaker: Number(r.fee_maker),
  feeTaker: Number(r.fee_taker),
  feeFlat: Number(r.fee_flat),
  slippageBps: Number(r.slippage_bps),
  evidence: String(r.evidence),
  version: Number(r.version),
  updatedAt: Number(r.updated_at),
});

export async function getPaperBaseline(db: D1Database): Promise<PaperBaseline | null> {
  const row = await db
    .prepare("SELECT * FROM paper_trading_config WHERE id = 'global'")
    .first<Record<string, unknown>>();
  return row ? rowToBaseline(row) : null;
}

export function upsertPaperBaselineStmt(db: D1Database, baseline: PaperBaseline) {
  return db
    .prepare(
      `INSERT INTO paper_trading_config
       (id, account_id, initial_cash, fee_maker, fee_taker, fee_flat, slippage_bps, evidence, version, updated_at)
       VALUES ('global', ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET account_id = excluded.account_id,
         initial_cash = excluded.initial_cash, fee_maker = excluded.fee_maker,
         fee_taker = excluded.fee_taker, fee_flat = excluded.fee_flat,
         slippage_bps = excluded.slippage_bps, evidence = excluded.evidence,
         version = excluded.version, updated_at = excluded.updated_at`,
    )
    .bind(
      baseline.accountId,
      baseline.initialCash,
      baseline.feeMaker,
      baseline.feeTaker,
      baseline.feeFlat,
      baseline.slippageBps,
      baseline.evidence,
      baseline.version,
      baseline.updatedAt,
    );
}

export function insertPaperOrderEventStmt(db: D1Database, event: PaperOrderEvent) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO paper_order_event
       (id, client_order_id, token_id, side, status, reason, signal_id, strategy_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      event.id,
      event.clientOrderId,
      event.tokenId,
      event.side,
      event.status,
      event.reason,
      event.signalId,
      event.strategyVersion,
      event.createdAt,
    );
}

export async function listPaperOrderEvents(db: D1Database, limit = 30): Promise<PaperOrderEvent[]> {
  const rows = await db
    .prepare("SELECT * FROM paper_order_event ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    id: String(r.id),
    clientOrderId: String(r.client_order_id),
    tokenId: String(r.token_id),
    side: r.side as PaperOrderEvent["side"],
    status: String(r.status),
    reason: r.reason == null ? null : String(r.reason),
    signalId: r.signal_id == null ? null : String(r.signal_id),
    strategyVersion: String(r.strategy_version),
    createdAt: Number(r.created_at),
  }));
}

export async function listRecentSimOrders(db: D1Database, limit = 30): Promise<SimOrder[]> {
  const rows = await db
    .prepare("SELECT * FROM sim_order ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    orderId: String(r.order_id),
    clientOrderId: String(r.client_order_id),
    accountId: String(r.account_id),
    tokenId: String(r.token_id),
    scope: r.scope as SimOrder["scope"],
    side: r.side as SimOrder["side"],
    status: r.status as SimOrder["status"],
    price: Number(r.price),
    amount: Number(r.amount),
    filled: Number(r.filled),
    fee: Number(r.fee),
    strategyVersion: String(r.strategy_version),
    signalId: r.signal_id == null ? null : String(r.signal_id),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

const rowToTicker = (r: Record<string, unknown>): Ticker => ({
  symbol: String(r.symbol),
  source: r.source as SourceId,
  timestamp: Number(r.timestamp),
  open: r.open == null ? null : Number(r.open),
  high: r.high == null ? null : Number(r.high),
  low: r.low == null ? null : Number(r.low),
  close: r.close == null ? null : Number(r.close),
  last: Number(r.last),
  volume: r.volume == null ? null : Number(r.volume),
  quoteVolume: r.quote_volume == null ? null : Number(r.quote_volume),
  bid: r.bid == null ? null : Number(r.bid),
  ask: r.ask == null ? null : Number(r.ask),
  quality: r.quality as Ticker["quality"],
  raw: r.raw == null ? null : String(r.raw),
  assetClass: (r.asset_class as AssetClass | null) ?? undefined,
});

/** 按时间升序返回同一标的最近 limit 条真实 Ticker（无未来数据）。 */
export async function listTickerHistory(
  db: D1Database,
  symbol: string,
  source: SourceId,
  limit = 40,
): Promise<Ticker[]> {
  const rows = await db
    .prepare(
      `SELECT symbol, source, asset_class, timestamp, open, high, low, close, last, volume, quote_volume,
              bid, ask, quality, raw
       FROM (SELECT * FROM market_ticker WHERE symbol = ? AND source = ?
             ORDER BY observed_at DESC LIMIT ?)
       ORDER BY timestamp ASC`,
    )
    .bind(symbol, source, limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(rowToTicker);
}

/** 最近未产生订单的 BUY/SELL 信号（按 signal_id 幂等）。 */
export async function listUnfilledSignals(db: D1Database, limit = 10): Promise<Signal[]> {
  const rows = await db
    .prepare(
      `SELECT s.* FROM signal s
       LEFT JOIN sim_order o ON o.signal_id = s.signal_id
       WHERE o.signal_id IS NULL AND s.action IN ('BUY', 'SELL')
       ORDER BY s.created_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? [])
    .map((r) => ({
      signalId: String(r.signal_id),
      tokenId: String(r.token_id),
      scope: r.scope as Signal["scope"],
      action: r.action as Signal["action"],
      direction: r.direction as Signal["direction"],
      tag: String(r.tag),
      dedupeKey: String(r.dedupe_key),
      ringScore: Number(r.ring_score),
      confidence: Number(r.confidence),
      snapshotId: String(r.snapshot_id),
      strategyVersion: String(r.strategy_version),
      createdAt: Number(r.created_at),
    }))
    .reverse();
}
