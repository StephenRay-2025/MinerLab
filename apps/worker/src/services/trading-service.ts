import {
  assertTransition,
  DEFAULT_RISK_LIMITS,
  type AuditAction,
  type AuditLog,
  type LedgerEntry,
  type OrderBookLevel,
  type RiskLimits,
  type SimAccount,
  type SimOrder,
} from "@memelab/contracts";
import {
  auditStmt,
  getAccount,
  getLedger,
  getOrderByClientId,
  getPosition,
  ledgerStmt,
  listAudit,
  listPositions,
} from "../repositories/trading";
import { dayKeyOf } from "../risk/portfolio-risk";
import {
  checkRiskLimits,
  matchAmm,
  matchCexOrderBook,
  type MatchResult,
} from "../trading/matching";
import { createPortfolioRiskService } from "./portfolio-risk-service";

export interface TradingServiceOptions {
  db: D1Database;
  now: () => number;
  limits?: RiskLimits;
}

export interface SubmitOrderInput {
  accountId: string;
  clientOrderId: string;
  tokenId: string;
  scope: "cex" | "solana";
  side: "BUY" | "SELL";
  price: number;
  amount: number;
  strategyVersion: string;
  signalId?: string | null;
  /** CEX 盘口档位；Solana 用 quotePrice/liquidityUsd。 */
  orderBook?: OrderBookLevel[];
  quotePrice?: number;
  liquidityUsd?: number | null;
}

export interface SubmitResult {
  order: SimOrder | null;
  match: MatchResult | null;
  duplicate: boolean;
  reason?: string;
}

const newId = () => crypto.randomUUID();

/** 初始化一个模拟账户（幂等）。 */
export async function ensureAccount(
  db: D1Database,
  accountId: string,
  initialCash: number,
  now: number,
): Promise<SimAccount> {
  let account = await getAccount(db, accountId);
  if (!account) {
    account = {
      accountId,
      baseCurrency: "USDT",
      cash: initialCash,
      lockedCash: 0,
      realizedPnl: 0,
      updatedAt: now,
    };
    const openLedger: LedgerEntry = {
      id: newId(),
      accountId,
      type: "DEPOSIT",
      amount: initialCash,
      currency: "USDT",
      refId: accountId,
      memo: "Initial simulated deposit",
      createdAt: now,
    };
    await db.batch([
      createAccountStmt(db, account),
      ledgerStmt(db, openLedger),
      auditStmt(db, makeAudit("LEDGER_POST", "account", accountId, "Initial deposit", now)),
    ]);
  }
  return account;
}

function createAccountStmt(db: D1Database, account: SimAccount) {
  return db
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
    );
}

function makeAudit(
  action: AuditAction,
  entityType: string,
  entityId: string,
  detail: string,
  now: number,
): AuditLog {
  return {
    id: newId(),
    action,
    entityType,
    entityId,
    detail: detail.slice(0, 500),
    createdAt: now,
  };
}

/**
 * 提交模拟订单（T006-T007 / ADR-0005）：
 * 幂等(client_order_id) -> 风控 -> 锁余额 -> 模拟撮合 -> 单事务记账(流水/仓位/订单/审计) -> 对账。
 * 纯模拟：不调用任何真实交易端点（SIM_ONLY 由 sim-guard 静态保证）。
 */
export async function submitSimOrder(
  input: SubmitOrderInput,
  options: TradingServiceOptions,
): Promise<SubmitResult> {
  const { db, now } = options;
  const limits = options.limits ?? DEFAULT_RISK_LIMITS;
  const nowMs = now();

  // 幂等：同 client_order_id 直接返回已有订单，不重复下单。
  const existing = await getOrderByClientId(db, input.clientOrderId);
  if (existing) return { order: existing, match: null, duplicate: true };

  const account = await getAccount(db, input.accountId);
  if (!account) return { order: null, match: null, duplicate: false, reason: "ACCOUNT_NOT_FOUND" };
  if (input.price <= 0 || input.amount <= 0) {
    return { order: null, match: null, duplicate: false, reason: "INVALID_ORDER" };
  }

  // G3 Kill Switch 最高优先级：停机后任何新单一律拒绝（含预算不足的情况）。
  const portfolio = createPortfolioRiskService({ db, now });
  if ((await portfolio.killSwitch()).active) {
    return { order: null, match: null, duplicate: false, reason: "KILL_SWITCH_ACTIVE" };
  }

  // 基础前提：预算充足性（BudgetChecker 先于组合风控）。
  // BUY 需有足够可用现金；SELL 需有足够实际持仓（K03），不依赖撮合后仓位变负。
  const notional = input.price * input.amount;
  if (input.side === "BUY" && notional > account.cash) {
    return { order: null, match: null, duplicate: false, reason: "INSUFFICIENT_CASH" };
  }
  const position = await getPosition(db, input.accountId, input.tokenId);
  if (input.side === "SELL" && (position?.amount ?? 0) < input.amount) {
    return { order: null, match: null, duplicate: false, reason: "INSUFFICIENT_POSITION" };
  }

  // G3 组合级风控：单笔/日/总限额、集中度、持仓数与日止损。
  const portfolioDecision = await portfolio.preTradeCheck({
    accountId: input.accountId,
    side: input.side,
    tokenId: input.tokenId,
    price: input.price,
    amount: input.amount,
  });
  if (!portfolioDecision.allowed) {
    return { order: null, match: null, duplicate: false, reason: portfolioDecision.reasons[0] };
  }

  // 风控检查（仓位限制用当前账户权益近似）。
  const risk = checkRiskLimits({
    side: input.side,
    entryPrice: input.price,
    currentPrice: input.price,
    positionValue: input.amount * input.price,
    accountEquity: account.cash + account.lockedCash,
    orderAgeMs: 0,
    limits,
  });
  if (risk.action === "REJECT") {
    return { order: null, match: null, duplicate: false, reason: risk.reason };
  }

  const orderId = newId();
  const statusAtCreate = "PENDING_CREATE" as const;
  assertTransition(statusAtCreate, "OPEN");

  // 锁余额（BUY 锁现金；SELL 锁仓位由撮合时处理）。
  const lockedCash = input.side === "BUY" ? notional : 0;
  const cashAfterLock = account.cash - lockedCash;

  // 模拟撮合。
  const match =
    input.scope === "cex"
      ? matchCexOrderBook(input.side, input.amount, input.orderBook ?? [], limits)
      : matchAmm(
          input.side,
          input.amount,
          input.quotePrice ?? 0,
          input.liquidityUsd ?? null,
          limits,
        );

  if (match.status === "FAILED" || match.filledAmount <= 0) {
    assertTransition("OPEN", "FAILED");
    const failAudit = makeAudit("ORDER_FAIL", "order", orderId, "Matching failed", nowMs);
    await db.batch([auditStmt(db, failAudit)]);
    return { order: null, match, duplicate: false, reason: "MATCH_FAILED" };
  }

  const finalStatus = match.status === "FILLED" ? "FILLED" : "PARTIALLY_FILLED";
  assertTransition("OPEN", finalStatus);

  const order: SimOrder = {
    orderId,
    clientOrderId: input.clientOrderId,
    accountId: input.accountId,
    tokenId: input.tokenId,
    scope: input.scope,
    side: input.side,
    status: finalStatus,
    price: match.avgPrice,
    amount: input.amount,
    filled: match.filledAmount,
    fee: match.totalFee,
    strategyVersion: input.strategyVersion,
    signalId: input.signalId ?? null,
    createdAt: nowMs,
    updatedAt: nowMs,
  };

  // 仓位与已实现盈亏（复用前置持仓校验读取的快照）。
  const signed = input.side === "BUY" ? match.filledAmount : -match.filledAmount;
  const prevAmount = position?.amount ?? 0;
  const newAmount = prevAmount + signed;
  const prevAvg = position?.avgPrice ?? 0;
  const newAvg =
    newAmount > 0
      ? input.side === "BUY" && prevAmount >= 0
        ? (prevAvg * prevAmount + match.avgPrice * match.filledAmount) / newAmount
        : prevAvg
      : 0;
  const realizedDelta =
    input.side === "SELL" && prevAmount > 0
      ? (match.avgPrice - prevAvg) * Math.min(match.filledAmount, prevAmount)
      : 0;

  // 单事务：扣款/入账+订单+流水+仓位+成交+审计。
  // 注意：锁余额是内存中的瞬态步骤（DB 的 locked_cash 最终归 0），
  // 从未写过 LOCK 流水，因此也不能写 UNLOCK 流水，否则对账会出现 lockedCash 的差额。
  const tradeEntry: LedgerEntry =
    input.side === "BUY"
      ? {
          id: newId(),
          accountId: input.accountId,
          type: "TRADE_DEBIT",
          amount: -(match.avgPrice * match.filledAmount),
          currency: "USDT",
          refId: orderId,
          memo: "Simulated buy",
          createdAt: nowMs,
        }
      : {
          id: newId(),
          accountId: input.accountId,
          type: "TRADE_CREDIT",
          amount: match.avgPrice * match.filledAmount,
          currency: "USDT",
          refId: orderId,
          memo: "Simulated sell",
          createdAt: nowMs,
        };
  const feeEntry: LedgerEntry = {
    id: newId(),
    accountId: input.accountId,
    type: "FEE",
    amount: -match.totalFee,
    currency: "USDT",
    refId: orderId,
    memo: "Simulated trading fee",
    createdAt: nowMs,
  };
  // 已实现盈亏是账户上的派生统计值，已隐含在卖出所得中，
  // 不作为独立的现金流水入账，否则对账时 ledgerSum 会与 cash 重复计算。

  const cashDelta =
    input.side === "BUY"
      ? -(match.avgPrice * match.filledAmount) - match.totalFee
      : match.avgPrice * match.filledAmount - match.totalFee;
  const newCash = cashAfterLock + (input.side === "BUY" ? lockedCash : 0) + cashDelta;
  const newRealized = account.realizedPnl + realizedDelta;

  const statements = [
    db
      .prepare(
        "UPDATE sim_account SET cash = ?, locked_cash = ?, realized_pnl = ?, updated_at = ? WHERE account_id = ?",
      )
      .bind(newCash, 0, newRealized, nowMs, input.accountId),
    insertOrderStmt(db, order),
    ledgerStmt(db, tradeEntry),
    ledgerStmt(db, feeEntry),
    db
      .prepare(
        `INSERT INTO position (token_id, account_id, amount, avg_price, realized_pnl, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, token_id) DO UPDATE SET amount = excluded.amount,
         avg_price = excluded.avg_price, realized_pnl = excluded.realized_pnl, updated_at = excluded.updated_at`,
      )
      .bind(
        input.tokenId,
        input.accountId,
        newAmount,
        newAvg,
        (position?.realizedPnl ?? 0) + realizedDelta,
        nowMs,
      ),
    ...match.fills.map((fill, idx) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO fill (id, order_id, trade_id, price, amount, fee, liquidity, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          newId(),
          orderId,
          `${orderId}-fill-${idx}`,
          fill.price,
          fill.amount,
          fill.fee,
          fill.liquidity,
          nowMs,
        ),
    ),
    auditStmt(
      db,
      makeAudit("ORDER_CREATE", "order", orderId, `Created ${input.side} ${input.amount}`, nowMs),
    ),
    auditStmt(
      db,
      makeAudit(
        "ORDER_FILL",
        "order",
        orderId,
        `Filled ${match.filledAmount} @ ${match.avgPrice.toFixed(4)} (${finalStatus})`,
        nowMs,
      ),
    ),
    auditStmt(
      db,
      makeAudit("LEDGER_POST", "account", input.accountId, `Order ${orderId} ledger posted`, nowMs),
    ),
    portfolio.upsertDailyStatStmt(
      input.accountId,
      dayKeyOf(nowMs),
      match.avgPrice * match.filledAmount,
      realizedDelta,
      nowMs,
    ),
  ];
  await db.batch(statements);

  return { order: getOrderSyncFallback(order), match, duplicate: false };
}

function insertOrderStmt(db: D1Database, order: SimOrder) {
  return db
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
    );
}

/** 返回已构造的 order 对象（避免额外一次 D1 查询）。 */
function getOrderSyncFallback(order: SimOrder): SimOrder {
  return order;
}

/** 对账：核对账户现金与账本累计是否一致。 */
export async function reconcileAccount(
  db: D1Database,
  accountId: string,
): Promise<{ consistent: boolean; cash: number; ledgerSum: number; discrepancy: number }> {
  const account = await getAccount(db, accountId);
  const ledger = await getLedger(db, accountId);
  const ledgerSum = ledger.reduce((sum, e) => sum + e.amount, 0);
  const cash = account?.cash ?? 0;
  const discrepancy = cash - ledgerSum;
  return {
    consistent: Math.abs(discrepancy) < 1e-6,
    cash,
    ledgerSum,
    discrepancy,
  };
}

/** 重放（P1）：从审计日志重建某实体的操作序列，用于核对，不重放资金副作用。 */
export async function replayAudit(db: D1Database, entityId: string): Promise<AuditLog[]> {
  return listAudit(db, entityId);
}

/** 账户快照：余额+仓位（供 Dashboard 预研）。 */
export async function accountSnapshot(db: D1Database, accountId: string) {
  const account = await getAccount(db, accountId);
  const positions = await listPositions(db, accountId);
  return { account, positions };
}
