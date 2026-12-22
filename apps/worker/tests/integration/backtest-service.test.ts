import { env } from "cloudflare:test";
import type { BacktestConfig, OHLCV } from "@memelab/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import {
  getBacktestReport,
  getBacktestRun,
  getBacktestTrades,
  getEquityCurve,
  listBacktestRuns,
} from "../../src/repositories/backtest";
import { executeBacktest } from "../../src/services/backtest-service";

const BASE_TS = 1_700_000_000_000;
const INTERVAL_MS = 60_000;
const NOW = 1_800_000_000_000;

const config: BacktestConfig = {
  symbol: "BTC/USDT",
  scope: "cex",
  source: "binance",
  interval: "1m",
  startTs: BASE_TS,
  endTs: BASE_TS + 19 * INTERVAL_MS,
  initialCash: 10_000,
  startupCandleCount: 2,
  fees: { maker: 0.001, taker: 0.002, flat: 0 },
  slippage: 0.001,
  strategyVersion: "v0.5.0",
};

function candle(i: number, open: number, close: number): OHLCV {
  return [
    BASE_TS + i * INTERVAL_MS,
    open,
    Math.max(open, close),
    Math.min(open, close),
    close,
    1000,
  ];
}

const CANDLES: OHLCV[] = Array.from({ length: 20 }, (_, i) => {
  if (i === 4) return candle(i, 100, 105); // +5% -> BUY 信号
  if (i === 5) return candle(i, 105, 106); // 下一根 open 成交买入
  if (i === 8) return candle(i, 106, 90); // 下跌 -> SELL 信号
  if (i === 9) return candle(i, 90, 90); // 下一根 open 成交卖出
  return candle(i, 100, 100);
});

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM backtest_report"),
    env.DB.prepare("DELETE FROM equity_curve"),
    env.DB.prepare("DELETE FROM backtest_trade"),
    env.DB.prepare("DELETE FROM backtest_run"),
    env.DB.prepare("DELETE FROM ohlcv_candle"),
    env.DB.prepare("DELETE FROM risk_evaluation"),
  ]);
}

async function insertCandles(candles: readonly OHLCV[]): Promise<void> {
  const stmts = candles.map((c, i) =>
    env.DB.prepare(
      `INSERT INTO ohlcv_candle
       (id, symbol, source, timeframe, ts, o, h, l, c, v, quality, observed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      `candle-${i}`,
      config.symbol,
      config.source,
      config.interval,
      c[0],
      c[1],
      c[2],
      c[3],
      c[4],
      c[5],
      "fresh",
      NOW,
    ),
  );
  await env.DB.batch(stmts);
}

describe("backtest service (real D1)", () => {
  beforeEach(async () => {
    await reset();
  });

  it("落库 run/trade/equity/report，读取与返回结果一致", async () => {
    await insertCandles(CANDLES);
    const result = await executeBacktest(config, { db: env.DB, now: () => NOW });

    expect(result.trades.length).toBeGreaterThan(0);
    expect(result.equityCurve).toHaveLength(CANDLES.length);

    const run = await getBacktestRun(env.DB, result.runId);
    expect(run).toMatchObject({
      run_id: result.runId,
      symbol: config.symbol,
      status: "COMPLETED",
      engine_version: "0.8.0",
      candle_count: CANDLES.length,
    });

    const trades = await getBacktestTrades(env.DB, result.runId);
    expect(trades).toEqual(result.trades);

    const curve = await getEquityCurve(env.DB, result.runId);
    expect(curve).toEqual(result.equityCurve);

    const report = await getBacktestReport(env.DB, result.runId);
    expect(report).toEqual(result.report);
    expect(report?.limitations.join(" ")).toContain("Alpha/Beta");

    const runs = await listBacktestRuns(env.DB);
    expect(runs.map((r) => r.run_id)).toContain(result.runId);
  });

  it("同输入两次运行结果完全一致（可重复性）", async () => {
    await insertCandles(CANDLES);
    const first = await executeBacktest(config, { db: env.DB, now: () => NOW });
    const second = await executeBacktest(config, { db: env.DB, now: () => NOW + 1000 });

    expect(second.runId).toBe(first.runId);
    expect(second.metrics).toEqual(first.metrics);
    expect(second.trades).toEqual(first.trades);
    expect(second.equityCurve).toEqual(first.equityCurve);
    expect(second.report).toEqual(first.report);
    expect(await getBacktestReport(env.DB, first.runId)).toEqual(
      await getBacktestReport(env.DB, second.runId),
    );
  });

  it("无历史数据时仍产出可审计的覆盖报告，不伪造交易", async () => {
    const result = await executeBacktest(config, { db: env.DB, now: () => NOW });
    expect(result.coverage.candleCount).toBe(0);
    expect(result.trades).toHaveLength(0);
    expect(result.metrics.tradeCount).toBe(0);
    expect(result.report.limitations.join(" ")).toContain("无历史 K 线");
    expect(await getBacktestReport(env.DB, result.runId)).toEqual(result.report);
  });
});
