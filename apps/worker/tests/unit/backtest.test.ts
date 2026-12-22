import {
  DEFAULT_RISK_LIMITS,
  type BacktestConfig,
  type BacktestTrade,
  type EquityPoint,
  type OHLCV,
} from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import { runBacktest } from "../../src/backtest/backtest-engine";
import { analyzeDataCoverage, parseIntervalMs } from "../../src/backtest/coverage";
import { simulateExecution } from "../../src/backtest/execution";
import { computeBacktestMetrics, computeBaselineReturnPct } from "../../src/backtest/metrics";
import { buildBacktestReport } from "../../src/backtest/report";
import { reconstructDecision } from "../../src/backtest/signals";
import { runRollingValidation, splitInSampleOutOfSample } from "../../src/backtest/validation";

const BASE_TS = 1_700_000_000_000;
const INTERVAL_MS = 60_000;

function candle(index: number, open: number, close: number, volume = 1000): OHLCV {
  return [
    BASE_TS + index * INTERVAL_MS,
    open,
    Math.max(open, close),
    Math.min(open, close),
    close,
    volume,
  ];
}

function config(overrides: Partial<BacktestConfig> = {}): BacktestConfig {
  return {
    symbol: "BTC/USDT",
    scope: "cex",
    source: "binance",
    interval: "1m",
    startTs: BASE_TS,
    endTs: BASE_TS + 20 * INTERVAL_MS,
    initialCash: 10_000,
    startupCandleCount: 0,
    fees: { maker: 0.001, taker: 0.002, flat: 0 },
    slippage: 0,
    strategyVersion: "v0.5.0",
    ...overrides,
  };
}

/** 构造一根高动量 K 线，使 v0.5.0 策略产生 BUY 信号。 */
function risingSeries(surgeIndex: number): OHLCV[] {
  const candles: OHLCV[] = [];
  for (let i = 0; i < 12; i++) {
    if (i === surgeIndex) {
      candles.push(candle(i, 105, 1050, 1000)); // 未来价格暴涨 10x
    } else if (i === surgeIndex - 1) {
      candles.push(candle(i, 100, 105, 1000)); // +5% 动量 -> BUY
    } else {
      candles.push(candle(i, 100, 100, 1000));
    }
  }
  return candles;
}

describe("B001 数据覆盖分析", () => {
  it("按时间升序整理并检测缺口、样本不足", () => {
    const c = [
      candle(2, 100, 100),
      candle(0, 100, 100),
      candle(5, 100, 100), // 与 2 之间缺 2 根
    ];
    const report = analyzeDataCoverage(c, "1m", { minCandles: 10 });
    expect(report.candleCount).toBe(3);
    expect(report.startTs).toBe(BASE_TS);
    expect(report.endTs).toBe(BASE_TS + 5 * INTERVAL_MS);
    expect(report.expectedIntervalMs).toBe(60_000);
    expect(report.gaps).toEqual([
      { fromTs: BASE_TS, toTs: BASE_TS + 2 * INTERVAL_MS, missingCandles: 1 },
      { fromTs: BASE_TS + 2 * INTERVAL_MS, toTs: BASE_TS + 5 * INTERVAL_MS, missingCandles: 2 },
    ]);
    expect(report.limitations.join(" ")).toContain("样本不足");
    expect(report.limitations.join(" ")).toContain("时间缺口");
    expect(parseIntervalMs("4h")).toBe(14_400_000);
  });
});

describe("B002 shift(1) 防泄漏与启动期裁剪", () => {
  it("未来价格暴涨：信号不会在同根成交，成交价取下一根 open 而非 close", () => {
    const candles = risingSeries(4);
    expect(reconstructDecision(candles, 3, config()).action).toBe("BUY");

    // 前 3 根处于启动期，第 3 根产生首个 BUY 信号，第 4 根（暴涨根）执行
    const result = runBacktest(config({ startupCandleCount: 3 }), candles);
    const buy = result.trades.find((t) => t.signalTs === candles[3][0]);
    expect(buy).toBeDefined();
    // 关键：signalTs=第 3 根，成交 ts=第 4 根，且价格=第 4 根 open(105)，而非暴涨后的 close(1050)
    expect(buy?.ts).toBe(candles[4][0]);
    expect(buy?.side).toBe("BUY");
    expect(buy?.price).toBeCloseTo(105, 8);
    expect(result.trades.some((t) => t.ts === candles[3][0])).toBe(false);
    expect(result.equityCurve[3].positionAmount).toBe(0);
    expect(result.equityCurve[4].positionAmount).toBeGreaterThan(0);
  });

  it("最后一根产生的信号无下一根可成交，因此不产生交易", () => {
    const candles = [
      ...Array.from({ length: 10 }, (_, i) => candle(i, 100, 100, 1000)),
      candle(10, 100, 105, 1000),
    ];
    expect(reconstructDecision(candles, 10, config()).action).toBe("BUY");
    const result = runBacktest(config({ startupCandleCount: 10 }), candles);
    expect(result.trades).toHaveLength(0);
  });

  it("startupCandleCount 之前的 K 线不产生信号与成交", () => {
    const candles = risingSeries(6);
    const result = runBacktest(config({ startupCandleCount: 5 }), candles);
    expect(result.trades.every((t) => t.signalTs >= candles[5][0])).toBe(true);
    expect(result.trades.every((t) => t.ts > candles[5][0])).toBe(true);
    expect(result.equityCurve.slice(0, 6).every((p) => p.equity === 10_000)).toBe(true);
  });

  it("同一时刻不重复持仓且现金与仓位守恒", () => {
    const candles = risingSeries(4);
    const result = runBacktest(config({ slippage: 0.001 }), candles);
    let cash = 10_000;
    let position = 0;
    for (const trade of result.trades) {
      if (trade.status === "FAILED") continue;
      expect(trade.fee).toBeGreaterThan(0);
      expect(trade.price).toBeCloseTo(
        candles.find((c) => c[0] === trade.ts)![1] * (trade.side === "BUY" ? 1.001 : 0.999),
        6,
      );
      if (trade.side === "BUY") expect(position).toBeCloseTo(0, 10);
      else expect(position).toBeGreaterThan(0);
      cash = trade.cashAfter;
      position = trade.positionAfter;
      expect(cash).toBeGreaterThanOrEqual(0);
      const equityPoint = result.equityCurve.find((p) => p.ts === trade.ts)!;
      expect(equityPoint.equity).toBeCloseTo(
        cash + position * candles.find((c) => c[0] === trade.ts)![4],
        6,
      );
    }
  });
});

describe("B003/B004 信号重建与成交模拟", () => {
  it("复用 v0.5.0 策略评分：REJECT 风险结论禁止买入", () => {
    const candles = risingSeries(4);
    const decision = reconstructDecision(candles, 3, config(), undefined, "REJECT");
    expect(decision.score.strategyVersion).toBe("v0.5.0");
    expect(decision.action).toBeNull();
  });

  it("失败成交不记账（流动性为 0）", () => {
    const outcome = simulateExecution(
      {
        config: config(),
        limits: DEFAULT_RISK_LIMITS,
        liquidityUsd: 0,
        intervalMs: INTERVAL_MS,
      },
      {
        side: "BUY",
        candle: candle(1, 100, 100),
        cash: 10_000,
        positionAmount: 0,
        avgPrice: 0,
        positionFee: 0,
        entryTs: null,
        equity: 10_000,
      },
    );
    expect(outcome.status).toBe("FAILED");
    expect(outcome.cashAfter).toBe(10_000);
    expect(outcome.positionAfter).toBe(0);
    expect(outcome.fee).toBe(0);
  });

  it("solana 路径复用 matchAmm，手续费与滑点生效", () => {
    const outcome = simulateExecution(
      {
        config: config({ scope: "solana", source: "geckoterminal", slippage: 0.01 }),
        limits: { ...DEFAULT_RISK_LIMITS, maxPositionPct: 0.1 },
        liquidityUsd: 100_000,
        intervalMs: INTERVAL_MS,
      },
      {
        side: "BUY",
        candle: candle(1, 100, 100),
        cash: 10_000,
        positionAmount: 0,
        avgPrice: 0,
        positionFee: 0,
        entryTs: null,
        equity: 10_000,
      },
    );
    expect(outcome.status).toBe("FILLED");
    expect(outcome.price).toBeGreaterThan(101);
    expect(outcome.fee).toBeGreaterThan(0);
    expect(outcome.cashAfter).toBeCloseTo(10_000 - outcome.amount * outcome.price - outcome.fee, 6);
  });
});

describe("B005 指标公式与基线", () => {
  const eq = (ts: number, equity: number): EquityPoint => ({
    ts,
    equity,
    cash: equity,
    positionAmount: 0,
    price: equity,
    drawdownPct: 0,
  });
  const trade = (overrides: Partial<BacktestTrade>): BacktestTrade => ({
    tradeId: "t",
    runId: "r",
    symbol: "BTC/USDT",
    source: "binance",
    side: "BUY",
    signalTs: 1000,
    ts: 2000,
    price: 10,
    amount: 1,
    fee: 0,
    status: "FILLED",
    realizedPnl: 0,
    holdingMs: null,
    cashAfter: 0,
    positionAfter: 1,
    avgPriceAfter: 10,
    reason: null,
    ...overrides,
  });

  it("计算胜率、Profit Factor、最大回撤、持仓时间与 Calmar", () => {
    const trades = [
      trade({ tradeId: "b1", signalTs: 1000, ts: 2000, price: 10, amount: 1 }),
      trade({ tradeId: "s1", side: "SELL", signalTs: 3000, ts: 5000, price: 11, amount: 1 }),
      trade({ tradeId: "b2", signalTs: 6000, ts: 7000, price: 10, amount: 1 }),
      trade({ tradeId: "s2", side: "SELL", signalTs: 8000, ts: 9000, price: 9, amount: 1 }),
    ];
    const metrics = computeBacktestMetrics({
      initialCash: 100,
      equityCurve: [eq(1000, 100), eq(2000, 120), eq(3000, 90), eq(4000, 110)],
      trades,
      baselineReturnPct: 5,
      periodsPerYear: 1,
    });
    expect(metrics.winRate).toBe(0.5);
    expect(metrics.profitFactor).toBeCloseTo(1, 8);
    expect(metrics.maxDrawdownPct).toBeCloseTo(25, 8); // (120-90)/120
    expect(metrics.avgHoldingMs).toBe(2500);
    expect(metrics.tradeCount).toBe(4);
    expect(metrics.finalEquity).toBe(110);
    expect(metrics.totalReturnPct).toBeCloseTo(10, 8);
    const annualized = ((110 / 100) ** (1 / 3) - 1) * 100;
    expect(metrics.calmar).toBeCloseTo(annualized / 25, 8);
    expect(metrics.baselineReturnPct).toBe(5);
    expect(metrics.sharpe).not.toBeNull();
    expect(metrics.sortino).not.toBeNull();
  });

  it("无亏损时 Profit Factor = null；全亏时 = 0", () => {
    const base = {
      initialCash: 100,
      equityCurve: [eq(1, 100)],
      baselineReturnPct: 0,
      periodsPerYear: 365,
    };
    const winner = [
      trade({ side: "BUY", price: 10, amount: 1 }),
      trade({ side: "SELL", price: 12, amount: 1 }),
    ];
    const loser = [
      trade({ side: "BUY", price: 10, amount: 1 }),
      trade({ side: "SELL", price: 8, amount: 1 }),
    ];
    expect(computeBacktestMetrics({ ...base, trades: winner }).profitFactor).toBeNull();
    expect(computeBacktestMetrics({ ...base, trades: loser }).profitFactor).toBe(0);
    expect(computeBacktestMetrics({ ...base, trades: [] }).profitFactor).toBe(0);
  });

  it("1/N 等权基线可复现", () => {
    const a = [candle(0, 100, 100), candle(1, 100, 150)];
    const b = [candle(0, 100, 100), candle(1, 100, 80)];
    expect(computeBaselineReturnPct([a, b])).toBeCloseTo(15, 8);
    expect(computeBaselineReturnPct([a, b])).toBe(computeBaselineReturnPct([a, b]));
  });
});

describe("B006 时间切分与滚动验证", () => {
  it("in-sample/out-of-sample 不重叠，训练段指标不依赖测试段数据", () => {
    const candles = risingSeries(4);
    const split = splitInSampleOutOfSample(candles, 0.7);
    expect(split.inSample.length + split.outOfSample.length).toBe(candles.length);
    expect(split.inSampleEndTs!).toBeLessThan(split.outOfSampleStartTs!);

    const { result } = runRollingValidation(config({ startupCandleCount: 1 }), candles, {
      windowCount: 3,
    });
    expect(result.noLeakage).toBe(true);
    const inSampleOnly = runBacktest(
      {
        ...config({ startupCandleCount: 1 }),
        startTs: split.inSample[0][0],
        endTs: split.inSampleEndTs!,
      },
      split.inSample,
    );
    expect(result.inSample).toEqual(inSampleOnly.metrics);
    for (const win of result.windows) {
      expect(win.trainEndTs).toBeLessThan(win.testStartTs);
    }
  });
});

describe("B007 报告披露", () => {
  it("含覆盖、样本、版本、指标口径与限制披露，且不含 Alpha/Beta 字段", () => {
    const candles = risingSeries(4);
    const result = runBacktest(config({ startupCandleCount: 1 }), candles);
    const report = buildBacktestReport({
      runId: result.runId,
      generatedAt: result.report.generatedAt,
      config: result.config,
      coverage: result.coverage,
      metrics: result.metrics,
      baseline: result.baseline,
    });
    expect(report.sampleCount).toBe(candles.length);
    expect(report.engineVersion).toBe("0.8.0");
    expect(report.strategyVersion).toBe("v0.5.0");
    expect(report.coverage.candleCount).toBe(candles.length);
    expect(report.metricDefinitions.sharpe).toContain("年化");
    expect(report.metricDefinitions.sortino).toContain("年化");
    expect(report.metricDefinitions.calmar).toContain("年化");
    const text = report.limitations.join(" ");
    expect(text).toContain("无真实");
    expect(text).toContain("滑点");
    expect(text).toContain("Alpha/Beta");
    expect(text).toContain("幸存者偏差");
    const keys: string[] = [];
    const collect = (obj: unknown): void => {
      if (obj && typeof obj === "object") {
        for (const [k, v] of Object.entries(obj)) {
          keys.push(k.toLowerCase());
          collect(v);
        }
      }
    };
    collect(report);
    expect(keys.some((k) => k === "alpha" || k === "beta")).toBe(false);
  });
});
