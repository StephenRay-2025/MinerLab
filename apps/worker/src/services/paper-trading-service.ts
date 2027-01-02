import {
  DEFAULT_RISK_LIMITS,
  type PaperBaseline,
  type PaperBaselineCommand,
  type PaperCycleSummary,
  type PaperOrderCommand,
  type PaperOrderEvent,
  type PaperOrderResult,
  type PaperStatus,
  type RiskLimits,
  type SourceId,
} from "@memelab/contracts";
import { auditStmt } from "../repositories/trading";
import { getAccount, getPosition, listAudit } from "../repositories/trading";
import {
  getPaperBaseline,
  insertPaperOrderEventStmt,
  listPaperOrderEvents,
  listRecentSimOrders,
  listUnfilledSignals,
  upsertPaperBaselineStmt,
} from "../repositories/paper-trading";
import { getLatestTicker } from "../repositories/market-data";
import { buildConservativeOrderBook, orderAmountForSignal } from "../trading/paper-execution";
import { ensureAccount, reconcileAccount, submitSimOrder } from "./trading-service";
import { runLiveStrategies } from "./live-strategy-service";

/**
 * 个人模拟盘执行服务（ENG-1 / ENG-3 / ENG-4 / ENG-5）：
 * - 虚拟资金基线与费用/滑点版本化配置（SIM_ONLY，无真实账户）
 * - 受保护下单入口与自动执行周期：信号 -> 组合风控 -> 保守盘口撮合 -> 事务账本 -> 对账
 * - 拒绝原因与成交事件均落 paper_order_event，可追溯
 */

export const DEFAULT_PAPER_ACCOUNT_ID = "g4-personal-sim";
export const DEFAULT_PAPER_BASELINE: Omit<PaperBaseline, "updatedAt"> = {
  id: "global",
  accountId: DEFAULT_PAPER_ACCOUNT_ID,
  initialCash: 10_000,
  feeMaker: 0.001,
  feeTaker: 0.001,
  feeFlat: 0,
  slippageBps: 10,
  evidence:
    "AlphaEngine G4 personal paper baseline: 10000 USDT virtual cash, 0.1% taker, 10bps conservative slippage",
  version: 1,
};

export interface PaperTradingServiceOptions {
  db: D1Database;
  now: () => number;
}

export function createPaperTradingService(options: PaperTradingServiceOptions) {
  const { db, now } = options;
  const ts = () => now();

  function limitsFor(baseline: PaperBaseline): RiskLimits {
    return {
      ...DEFAULT_RISK_LIMITS,
      feeMaker: baseline.feeMaker,
      feeTaker: baseline.feeTaker,
      feeFlat: baseline.feeFlat,
    };
  }

  /** 幂等初始化虚拟账户与配置基线（ENG-3）。 */
  async function ensureBaseline(): Promise<PaperBaseline> {
    const existing = await getPaperBaseline(db);
    if (existing) {
      await ensureAccount(db, existing.accountId, existing.initialCash, ts());
      return existing;
    }
    const baseline: PaperBaseline = { ...DEFAULT_PAPER_BASELINE, updatedAt: ts() };
    await db.batch([
      upsertPaperBaselineStmt(db, baseline),
      db
        .prepare(
          `INSERT OR IGNORE INTO audit_log (id, action, entity_type, entity_id, detail, created_at)
         VALUES (?, 'LEDGER_POST', 'paper_baseline', 'global', ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          `Paper baseline v${baseline.version}: ${baseline.initialCash} USDT virtual cash`,
          baseline.updatedAt,
        ),
    ]);
    await ensureAccount(db, baseline.accountId, baseline.initialCash, ts());
    return baseline;
  }

  /** 版本化变更虚拟资金/费用/滑点配置；必须附证据与操作者（章程 §2 第 6 条）。 */
  async function updateBaseline(command: PaperBaselineCommand): Promise<PaperBaseline> {
    const current = await ensureBaseline();
    const next: PaperBaseline = {
      id: "global",
      accountId: command.accountId,
      initialCash: command.initialCash,
      feeMaker: command.feeMaker,
      feeTaker: command.feeTaker,
      feeFlat: command.feeFlat,
      slippageBps: command.slippageBps,
      evidence: command.evidence,
      version: current.version + 1,
      updatedAt: ts(),
    };
    await db.batch([
      upsertPaperBaselineStmt(db, next),
      auditStmt(db, {
        id: crypto.randomUUID(),
        action: "LEDGER_POST",
        entityType: "paper_baseline",
        entityId: "global",
        detail: `Paper baseline v${next.version} by ${command.actor}: ${command.evidence}`.slice(
          0,
          500,
        ),
        createdAt: next.updatedAt,
      }),
    ]);
    return next;
  }

  async function recordEvent(event: Omit<PaperOrderEvent, "id" | "createdAt">): Promise<void> {
    await db.batch([
      insertPaperOrderEventStmt(db, { ...event, id: crypto.randomUUID(), createdAt: ts() }),
    ]);
  }

  /** 提交一笔模拟订单并留痕（ENG-1）。 */
  async function submitOrder(command: PaperOrderCommand): Promise<PaperOrderResult> {
    const baseline = await ensureBaseline();
    const result = await submitSimOrder(
      {
        ...command,
        accountId: baseline.accountId,
        signalId: command.signalId ?? null,
      },
      { db, now: ts, limits: limitsFor(baseline) },
    );
    await recordEvent({
      clientOrderId: command.clientOrderId,
      tokenId: command.tokenId,
      side: command.side,
      status: result.duplicate ? "DUPLICATE" : result.order ? result.order.status : "REJECTED",
      reason: result.reason ?? null,
      signalId: command.signalId ?? null,
      strategyVersion: command.strategyVersion,
    });
    return {
      order: result.order,
      match: result.match
        ? {
            status: result.match.status,
            filledAmount: result.match.filledAmount,
            avgPrice: result.match.avgPrice,
            totalFee: result.match.totalFee,
            fillCount: result.match.fills.length,
            basis: "explicit_input",
          }
        : null,
      duplicate: result.duplicate,
      reason: result.reason ?? null,
    };
  }

  /** 自动执行周期：先产生三策略实时信号，再按保守盘口把未成交信号送进模拟下单。 */
  async function runCycle(): Promise<PaperCycleSummary> {
    const baseline = await ensureBaseline();
    const live = await runLiveStrategies(db, ts());
    const signals = await listUnfilledSignals(db, 10);
    const account = await getAccount(db, baseline.accountId);
    const reasons: string[] = [];
    let submitted = 0;
    let filled = 0;

    for (const signal of signals) {
      const sep = signal.tokenId.indexOf(":");
      const symbol = sep > 0 ? signal.tokenId.slice(sep + 1) : signal.tokenId;
      const source = sourceFromTokenId(signal.tokenId);
      const ticker = await getLatestTicker(db, symbol, source);
      if (!ticker || ticker.quality === "invalid" || ticker.last <= 0) {
        reasons.push(`${signal.signalId}:NO_FRESH_TICKER`);
        await recordEvent({
          clientOrderId: `paper:${signal.signalId}`,
          tokenId: signal.tokenId,
          side: signal.action,
          status: "REJECTED",
          reason: "NO_FRESH_TICKER",
          signalId: signal.signalId,
          strategyVersion: signal.strategyVersion,
        });
        continue;
      }
      const position = await getPosition(db, baseline.accountId, signal.tokenId);
      const sized = orderAmountForSignal({
        side: signal.action,
        price: ticker.last,
        cash: account?.cash ?? 0,
        positionAmount: position?.amount ?? 0,
        maxOrderNotional: baseline.initialCash * 0.1,
      });
      if (sized.reason) {
        reasons.push(`${signal.signalId}:${sized.reason}`);
        await recordEvent({
          clientOrderId: `paper:${signal.signalId}`,
          tokenId: signal.tokenId,
          side: signal.action,
          status: "REJECTED",
          reason: sized.reason,
          signalId: signal.signalId,
          strategyVersion: signal.strategyVersion,
        });
        continue;
      }
      const book = buildConservativeOrderBook(ticker, signal.action, baseline.slippageBps);
      const result = await submitOrder({
        clientOrderId: `paper:${signal.signalId}`,
        tokenId: signal.tokenId,
        scope: signal.scope,
        side: signal.action,
        price: ticker.last,
        amount: sized.amount,
        strategyVersion: signal.strategyVersion,
        signalId: signal.signalId,
        orderBook: book.levels,
      });
      submitted += 1;
      if (result.match && result.match.status !== "FAILED") filled += 1;
      if (result.reason) reasons.push(`${signal.signalId}:${result.reason}`);
    }

    return {
      checkedAt: ts(),
      signalsEvaluated: live.evaluated + signals.length,
      ordersSubmitted: submitted,
      ordersFilled: filled,
      rejected: reasons.length,
      reasons,
    };
  }

  /** 状态汇总：基线、账户、对账、最近订单与拒绝原因。 */
  async function getStatus(): Promise<PaperStatus> {
    const baseline = await ensureBaseline();
    const [account, recon, recentEvents, recentOrders, strategyRows] = await Promise.all([
      getAccount(db, baseline.accountId),
      reconcileAccount(db, baseline.accountId),
      listPaperOrderEvents(db, 30),
      listRecentSimOrders(db, 30),
      db
        .prepare(
          `SELECT strategy_version, COUNT(*) AS n FROM signal
           WHERE tag = 'live-strategy' GROUP BY strategy_version ORDER BY n DESC`,
        )
        .all<{ strategy_version: string; n: number }>(),
    ]);
    return {
      baseline,
      account,
      reconciliation: recon,
      recentEvents,
      recentOrders,
      liveStrategies: (strategyRows.results ?? []).map((r) => ({
        strategyId: String(r.strategy_version),
        version: String(r.strategy_version),
        decisions: Number(r.n),
      })),
    };
  }

  /** 成交回放：从审计日志读取某订单的完整操作序列（只读）。 */
  async function replayOrder(orderId: string) {
    return listAudit(db, orderId);
  }

  return { ensureBaseline, updateBaseline, submitOrder, runCycle, getStatus, replayOrder };
}

function sourceFromTokenId(tokenId: string): SourceId {
  const idx = tokenId.indexOf(":");
  return (idx > 0 ? tokenId.slice(0, idx) : "binance") as SourceId;
}
