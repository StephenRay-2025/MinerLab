import type { Pool, RiskEvaluation, Signal, SimAccount, SimOrder, Token } from "@memelab/contracts";

/**
 * Dashboard 查询仓储（v0.7.0）：集中所有列表/详情读取，端点不直接拼 SQL。
 * 只返回真实已落库数据；无数据时返回空数组/null，由前端显示空状态，绝不伪造。
 */

export interface TickerRow {
  symbol: string;
  source: string;
  last: number;
  timestamp: number;
  quality: string;
  observed_at: number;
}

const mapTicker = (r: Record<string, unknown>): TickerRow => ({
  symbol: String(r.symbol),
  source: String(r.source),
  last: Number(r.last),
  timestamp: Number(r.timestamp),
  quality: String(r.quality),
  observed_at: Number(r.observed_at),
});

const mapToken = (r: Record<string, unknown>): Token => ({
  token_id: String(r.token_id),
  scope: r.scope as Token["scope"],
  symbol: String(r.symbol),
  name: r.name == null ? null : String(r.name),
  mint: r.mint == null ? null : String(r.mint),
  decimals: r.decimals == null ? null : Number(r.decimals),
  source: String(r.source),
  provenance: r.provenance as Token["provenance"],
  status: r.status as Token["status"],
  first_seen_at: Number(r.first_seen_at),
  last_seen_at: Number(r.last_seen_at),
  metadata_json: r.metadata_json == null ? null : String(r.metadata_json),
});

const mapPool = (r: Record<string, unknown>): Pool => ({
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
});

/** 每个 (source, symbol) 取最新一条 ticker。 */
export async function listLatestTickers(db: D1Database, limit = 50): Promise<TickerRow[]> {
  const rows = await db
    .prepare(
      `SELECT symbol, source, last, timestamp, quality, observed_at
       FROM market_ticker
       WHERE observed_at IN (SELECT MAX(observed_at) FROM market_ticker GROUP BY source, symbol)
       ORDER BY observed_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(mapTicker);
}

export async function listTokens(db: D1Database, limit = 50): Promise<Token[]> {
  const rows = await db
    .prepare("SELECT * FROM token ORDER BY last_seen_at DESC LIMIT ?")
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(mapToken);
}

export async function getTokenDetail(
  db: D1Database,
  tokenId: string,
): Promise<{ token: Token; pools: Pool[] } | null> {
  const row = await db
    .prepare("SELECT * FROM token WHERE token_id = ?")
    .bind(tokenId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  const poolRows = await db
    .prepare(
      `SELECT p.* FROM pool p JOIN token_pool tp ON tp.pool_id = p.pool_id
       WHERE tp.token_id = ? ORDER BY p.liquidity_usd DESC`,
    )
    .bind(tokenId)
    .all<Record<string, unknown>>();
  return { token: mapToken(row), pools: (poolRows.results ?? []).map(mapPool) };
}

export async function listSignals(db: D1Database, limit = 50): Promise<Signal[]> {
  const rows = await db
    .prepare("SELECT * FROM signal ORDER BY created_at DESC LIMIT ?")
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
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
  }));
}

export async function listOrders(db: D1Database, limit = 50): Promise<SimOrder[]> {
  const rows = await db
    .prepare("SELECT * FROM sim_order ORDER BY created_at DESC LIMIT ?")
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

export async function listRiskEvaluations(db: D1Database, limit = 50): Promise<RiskEvaluation[]> {
  const rows = await db
    .prepare("SELECT * FROM risk_evaluation ORDER BY created_at DESC LIMIT ?")
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    tokenId: String(r.token_id),
    scope: r.scope as RiskEvaluation["scope"],
    verdict: r.verdict as RiskEvaluation["verdict"],
    score: Number(r.score),
    ruleVersion: String(r.rule_version),
    evidence: [],
    notChecked: JSON.parse(String(r.not_checked)) as string[],
    evaluatedAt: Number(r.observed_at),
  }));
}

export async function getAccountById(
  db: D1Database,
  accountId: string,
): Promise<SimAccount | null> {
  const row = await db
    .prepare("SELECT * FROM sim_account WHERE account_id = ?")
    .bind(accountId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    accountId: String(row.account_id),
    baseCurrency: String(row.base_currency),
    cash: Number(row.cash),
    lockedCash: Number(row.locked_cash),
    realizedPnl: Number(row.realized_pnl),
    updatedAt: Number(row.updated_at),
  };
}

/** 系统概览统计（真实计数，无伪造）。 */
export async function getOverviewStats(db: D1Database) {
  const [tickers, tokens, pools, signals, orders, evaluations] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM market_ticker").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM token").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM pool").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM signal").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM sim_order").first<{ n: number }>(),
    db.prepare("SELECT COUNT(*) AS n FROM risk_evaluation").first<{ n: number }>(),
  ]);
  return {
    tickers: tickers?.n ?? 0,
    tokens: tokens?.n ?? 0,
    pools: pools?.n ?? 0,
    signals: signals?.n ?? 0,
    orders: orders?.n ?? 0,
    riskEvaluations: evaluations?.n ?? 0,
  };
}
