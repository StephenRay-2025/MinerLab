import {
  backtestReportSchema,
  sourceIdSchema,
  type BacktestReport,
  type BacktestRunSummary,
  type BacktestTrade,
  type EquityPoint,
  type OHLCV,
  type RiskVerdict,
  type SourceId,
} from "@memelab/contracts";
import { sortCandles } from "../backtest/coverage";

/**
 * 回测仓储（B001 / B008）：从 ohlcv_candle 读取历史数据并按时间升序整理；
 * 落库与读取 backtest_run / backtest_trade / equity_curve / backtest_report。
 * 数据覆盖分析纯函数由 backtest/coverage.ts 实现并在此重导出。
 */

export { analyzeDataCoverage, parseIntervalMs, sortCandles } from "../backtest/coverage";

const BATCH_SIZE = 80;

async function batchChunks(db: D1Database, statements: D1PreparedStatement[]): Promise<void> {
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    await db.batch(statements.slice(i, i + BATCH_SIZE));
  }
}

export interface HistoricalCandleQuery {
  symbol: string;
  source: SourceId;
  interval: string;
  startTs: number;
  endTs: number;
}

/** 读取指定 symbol/source/周期/时间范围的有效 K 线，按时间升序整理并去重。 */
export async function loadHistoricalCandles(
  db: D1Database,
  query: HistoricalCandleQuery,
): Promise<OHLCV[]> {
  const rows = await db
    .prepare(
      `SELECT ts, o, h, l, c, v FROM ohlcv_candle
       WHERE symbol = ? AND source = ? AND timeframe = ? AND ts >= ? AND ts <= ?
         AND quality != 'invalid'
       ORDER BY ts ASC`,
    )
    .bind(query.symbol, query.source, query.interval, query.startTs, query.endTs)
    .all<Record<string, unknown>>();
  const candles: OHLCV[] = (rows.results ?? []).map((r) => [
    Number(r.ts),
    Number(r.o),
    Number(r.h),
    Number(r.l),
    Number(r.c),
    Number(r.v),
  ]);
  return sortCandles(candles);
}

/** 读取历史风险结论（若有逐点快照，用于信号重建）。 */
export async function loadHistoricalRiskVerdicts(
  db: D1Database,
  query: { tokenId: string; scope: "cex" | "solana"; startTs: number; endTs: number },
): Promise<Array<{ ts: number; verdict: RiskVerdict }>> {
  const rows = await db
    .prepare(
      `SELECT observed_at, verdict FROM risk_evaluation
       WHERE token_id = ? AND scope = ? AND observed_at >= ? AND observed_at <= ?
       ORDER BY observed_at ASC`,
    )
    .bind(query.tokenId, query.scope, query.startTs, query.endTs)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    ts: Number(r.observed_at),
    verdict: r.verdict as RiskVerdict,
  }));
}

const mapRun = (r: Record<string, unknown>): BacktestRunSummary => ({
  run_id: String(r.run_id),
  symbol: String(r.symbol),
  source: sourceIdSchema.parse(String(r.source)),
  scope: r.scope as BacktestRunSummary["scope"],
  interval: String(r.interval),
  start_ts: Number(r.start_ts),
  end_ts: Number(r.end_ts),
  strategy_version: String(r.strategy_version),
  engine_version: String(r.engine_version),
  status: r.status as BacktestRunSummary["status"],
  config_json: String(r.config_json),
  candle_count: Number(r.candle_count),
  created_at: Number(r.created_at),
  completed_at: r.completed_at == null ? null : Number(r.completed_at),
});

export async function listBacktestRuns(db: D1Database, limit = 50): Promise<BacktestRunSummary[]> {
  const rows = await db
    .prepare("SELECT * FROM backtest_run ORDER BY created_at DESC, run_id DESC LIMIT ?")
    .bind(limit)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map(mapRun);
}

export async function getBacktestRun(
  db: D1Database,
  runId: string,
): Promise<BacktestRunSummary | null> {
  const row = await db
    .prepare("SELECT * FROM backtest_run WHERE run_id = ?")
    .bind(runId)
    .first<Record<string, unknown>>();
  return row ? mapRun(row) : null;
}

export async function insertBacktestRun(db: D1Database, run: BacktestRunSummary): Promise<void> {
  await db
    .prepare(
      `INSERT OR REPLACE INTO backtest_run
       (run_id, symbol, source, scope, interval, start_ts, end_ts, strategy_version,
        engine_version, status, config_json, candle_count, created_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      run.run_id,
      run.symbol,
      run.source,
      run.scope,
      run.interval,
      run.start_ts,
      run.end_ts,
      run.strategy_version,
      run.engine_version,
      run.status,
      run.config_json,
      run.candle_count,
      run.created_at,
      run.completed_at,
    )
    .run();
}

export async function insertBacktestTrades(
  db: D1Database,
  trades: readonly BacktestTrade[],
): Promise<void> {
  const statements = trades.map((t, index) =>
    db
      .prepare(
        `INSERT OR REPLACE INTO backtest_trade
         (trade_id, run_id, symbol, source, side, signal_ts, ts, price, amount, fee,
          status, realized_pnl, holding_ms, cash_after, position_after, avg_price_after,
          reason, seq)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        t.tradeId,
        t.runId,
        t.symbol,
        t.source,
        t.side,
        t.signalTs,
        t.ts,
        t.price,
        t.amount,
        t.fee,
        t.status,
        t.realizedPnl,
        t.holdingMs,
        t.cashAfter,
        t.positionAfter,
        t.avgPriceAfter,
        t.reason,
        index,
      ),
  );
  await batchChunks(db, statements);
}

export async function getBacktestTrades(db: D1Database, runId: string): Promise<BacktestTrade[]> {
  const rows = await db
    .prepare("SELECT * FROM backtest_trade WHERE run_id = ? ORDER BY seq ASC")
    .bind(runId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    tradeId: String(r.trade_id),
    runId: String(r.run_id),
    symbol: String(r.symbol),
    source: sourceIdSchema.parse(String(r.source)),
    side: r.side as BacktestTrade["side"],
    signalTs: Number(r.signal_ts),
    ts: Number(r.ts),
    price: Number(r.price),
    amount: Number(r.amount),
    fee: Number(r.fee),
    status: r.status as BacktestTrade["status"],
    realizedPnl: Number(r.realized_pnl),
    holdingMs: r.holding_ms == null ? null : Number(r.holding_ms),
    cashAfter: Number(r.cash_after),
    positionAfter: Number(r.position_after),
    avgPriceAfter: Number(r.avg_price_after),
    reason: r.reason == null ? null : String(r.reason),
  }));
}

export async function insertEquityCurve(
  db: D1Database,
  runId: string,
  points: readonly EquityPoint[],
): Promise<void> {
  const statements = points.map((p, index) =>
    db
      .prepare(
        `INSERT OR REPLACE INTO equity_curve
         (run_id, ts, seq, equity, cash, position_amount, price, drawdown_pct)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(runId, p.ts, index, p.equity, p.cash, p.positionAmount, p.price, p.drawdownPct),
  );
  await batchChunks(db, statements);
}

export async function getEquityCurve(db: D1Database, runId: string): Promise<EquityPoint[]> {
  const rows = await db
    .prepare("SELECT * FROM equity_curve WHERE run_id = ? ORDER BY ts ASC")
    .bind(runId)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    ts: Number(r.ts),
    equity: Number(r.equity),
    cash: Number(r.cash),
    positionAmount: Number(r.position_amount),
    price: Number(r.price),
    drawdownPct: Number(r.drawdown_pct),
  }));
}

export async function insertBacktestReport(
  db: D1Database,
  report: BacktestReport,
  createdAt: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT OR REPLACE INTO backtest_report
       (run_id, report_json, metrics_json, coverage_json, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(
      report.runId,
      JSON.stringify(report),
      JSON.stringify(report.metrics),
      JSON.stringify(report.coverage),
      createdAt,
    )
    .run();
}

export async function getBacktestReport(
  db: D1Database,
  runId: string,
): Promise<BacktestReport | null> {
  const row = await db
    .prepare("SELECT report_json FROM backtest_report WHERE run_id = ?")
    .bind(runId)
    .first<{ report_json: string }>();
  if (!row) return null;
  return backtestReportSchema.parse(JSON.parse(row.report_json));
}
