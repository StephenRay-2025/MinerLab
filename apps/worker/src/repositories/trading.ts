import type {
  AuditAction,
  AuditLog,
  LedgerEntry,
  Position,
  SimAccount,
  SimOrder,
} from "@memelab/contracts";

/** trading 仓储层：账户/账本/订单/成交/仓位/审计的 D1 读写。 */

const rowToAccount = (r: Record<string, unknown>): SimAccount => ({
  accountId: String(r.account_id),
  baseCurrency: String(r.base_currency),
  cash: Number(r.cash),
  lockedCash: Number(r.locked_cash),
  realizedPnl: Number(r.realized_pnl),
  updatedAt: Number(r.updated_at),
});

export async function getAccount(db: D1Database, accountId: string): Promise<SimAccount | null> {
  const row = await db
    .prepare("SELECT * FROM sim_account WHERE account_id = ?")
    .bind(accountId)
    .first<Record<string, unknown>>();
  return row ? rowToAccount(row) : null;
}

export async function createAccount(db: D1Database, account: SimAccount): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO sim_account (account_id, base_currency, cash, locked_cash, realized_pnl, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      account.accountId,
      account.baseCurrency,
      account.cash,
      account.lockedCash,
      account.realizedPnl,
      account.updatedAt,
    )
    .run();
}

export function ledgerStmt(db: D1Database, entry: LedgerEntry) {
  return db
    .prepare(
      `INSERT INTO ledger_entry (id, account_id, type, amount, currency, ref_id, memo, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      entry.id,
      entry.accountId,
      entry.type,
      entry.amount,
      entry.currency,
      entry.refId,
      entry.memo,
      entry.createdAt,
    );
}

export function auditStmt(db: D1Database, audit: AuditLog) {
  return db
    .prepare(
      `INSERT INTO audit_log (id, action, entity_type, entity_id, detail, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(audit.id, audit.action, audit.entityType, audit.entityId, audit.detail, audit.createdAt);
}

export async function insertOrder(db: D1Database, order: SimOrder): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO sim_order
       (order_id, client_order_id, account_id, token_id, scope, side, status, price, amount, filled, fee,
        strategy_version, signal_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      order.orderId,
      order.clientOrderId,
      order.accountId,
      order.tokenId,
      order.scope,
      order.side,
      order.status,
      order.price,
      order.amount,
      order.filled,
      order.fee,
      order.strategyVersion,
      order.signalId,
      order.createdAt,
      order.updatedAt,
    )
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function getOrderByClientId(
  db: D1Database,
  clientOrderId: string,
): Promise<SimOrder | null> {
  const row = await db
    .prepare("SELECT * FROM sim_order WHERE client_order_id = ?")
    .bind(clientOrderId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    orderId: String(row.order_id),
    clientOrderId: String(row.client_order_id),
    accountId: String(row.account_id),
    tokenId: String(row.token_id),
    scope: row.scope as SimOrder["scope"],
    side: row.side as SimOrder["side"],
    status: row.status as SimOrder["status"],
    price: Number(row.price),
    amount: Number(row.amount),
    filled: Number(row.filled),
    fee: Number(row.fee),
    strategyVersion: String(row.strategy_version),
    signalId: row.signal_id == null ? null : String(row.signal_id),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function getOrder(db: D1Database, orderId: string): Promise<SimOrder | null> {
  const row = await db
    .prepare("SELECT * FROM sim_order WHERE order_id = ?")
    .bind(orderId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    orderId: String(row.order_id),
    clientOrderId: String(row.client_order_id),
    accountId: String(row.account_id),
    tokenId: String(row.token_id),
    scope: row.scope as SimOrder["scope"],
    side: row.side as SimOrder["side"],
    status: row.status as SimOrder["status"],
    price: Number(row.price),
    amount: Number(row.amount),
    filled: Number(row.filled),
    fee: Number(row.fee),
    strategyVersion: String(row.strategy_version),
    signalId: row.signal_id == null ? null : String(row.signal_id),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export async function updateOrderStatus(
  db: D1Database,
  orderId: string,
  status: SimOrder["status"],
  filled: number,
  fee: number,
  now: number,
): Promise<void> {
  await db
    .prepare(
      "UPDATE sim_order SET status = ?, filled = ?, fee = ?, updated_at = ? WHERE order_id = ?",
    )
    .bind(status, filled, fee, now, orderId)
    .run();
}

export async function getPosition(
  db: D1Database,
  accountId: string,
  tokenId: string,
): Promise<Position | null> {
  const row = await db
    .prepare("SELECT * FROM position WHERE account_id = ? AND token_id = ?")
    .bind(accountId, tokenId)
    .first<Record<string, unknown>>();
  if (!row) return null;
  return {
    accountId: String(row.account_id),
    tokenId: String(row.token_id),
    amount: Number(row.amount),
    avgPrice: Number(row.avg_price),
    realizedPnl: Number(row.realized_pnl),
    updatedAt: Number(row.updated_at),
  };
}

export async function listPositions(db: D1Database, accountId: string): Promise<Position[]> {
  const rows = await db
    .prepare("SELECT * FROM position WHERE account_id = ?")
    .bind(accountId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    accountId: String(r.account_id),
    tokenId: String(r.token_id),
    amount: Number(r.amount),
    avgPrice: Number(r.avg_price),
    realizedPnl: Number(r.realized_pnl),
    updatedAt: Number(r.updated_at),
  }));
}

export async function listAudit(db: D1Database, entityId: string): Promise<AuditLog[]> {
  const rows = await db
    .prepare("SELECT * FROM audit_log WHERE entity_id = ? ORDER BY created_at")
    .bind(entityId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    id: String(r.id),
    action: r.action as AuditAction,
    entityType: String(r.entity_type),
    entityId: String(r.entity_id),
    detail: String(r.detail),
    createdAt: Number(r.created_at),
  }));
}

export async function getLedger(db: D1Database, accountId: string): Promise<LedgerEntry[]> {
  const rows = await db
    .prepare("SELECT * FROM ledger_entry WHERE account_id = ? ORDER BY created_at")
    .bind(accountId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    id: String(r.id),
    accountId: String(r.account_id),
    type: r.type as LedgerEntry["type"],
    amount: Number(r.amount),
    currency: String(r.currency),
    refId: String(r.ref_id),
    memo: String(r.memo),
    createdAt: Number(r.created_at),
  }));
}
