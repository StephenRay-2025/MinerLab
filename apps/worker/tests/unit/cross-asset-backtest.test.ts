import {
  assetClassSchema,
  crossAssetSuiteReportSchema,
  type CrossAssetBacktestConfig,
  type OHLCV,
} from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import {
  CROSS_ASSET_COST_MODELS,
  buildCrossAssetBacktestConfig,
  costModelFor,
  runCrossAssetBacktest,
  runCrossAssetSuite,
} from "../../src/backtest/cross-asset";

/** 显式声明的模型合成 K 线：仅用于引擎口径与确定性单测，不构成策略绩效证据。 */
function fixtureCandles(seed: number, kind: "trend" | "oscillate"): OHLCV[] {
  return Array.from({ length: 90 }, (_, i) => {
    const drift = kind === "trend" ? i * 0.35 : Math.sin((i + seed) / 6) * 8;
    const base = 100 + drift + seed;
    const wave = Math.sin(i / 2 + seed) * (kind === "trend" ? 1.5 : 3);
    const o = base;
    const c = base + wave;
    const h = Math.max(o, c) + 1.5;
    const l = Math.min(o, c) - 1.5;
    return [
      1_700_000_000_000 + i * 86_400_000,
      Number(o.toFixed(4)),
      Number(h.toFixed(4)),
      Number(l.toFixed(4)),
      Number(c.toFixed(4)),
      Number((1000 + i * 7 + seed).toFixed(4)),
    ];
  });
}

const SOURCE_BY_CLASS = {
  crypto_spot: "gateio",
  crypto_perp: "okx_swap",
  equity: "cnbc_quote",
  derivative: "deribit",
} as const;

const SYMBOL_BY_CLASS = {
  crypto_spot: "PRL/USDT",
  crypto_perp: "BTC-USDT-SWAP",
  equity: "AAPL",
  derivative: "BTC-30DEC26-48000-C",
} as const;

function buildInputs(): {
  configs: CrossAssetBacktestConfig[];
  candleMap: Record<string, OHLCV[]>;
} {
  const configs: CrossAssetBacktestConfig[] = [];
  const candleMap: Record<string, OHLCV[]> = {};
  let seed = 1;
  for (const assetClass of assetClassSchema.options) {
    const source = SOURCE_BY_CLASS[assetClass];
    const symbol = SYMBOL_BY_CLASS[assetClass];
    const candles = fixtureCandles(seed, assetClass === "equity" ? "oscillate" : "trend");
    const key = `${assetClass}:${source}:${symbol}:1d`;
    candleMap[key] = candles;
    for (const strategyId of ["ring_score", "momentum_breakout", "mean_reversion"] as const) {
      configs.push({
        symbol,
        assetClass,
        source,
        interval: "1d",
        startTs: candles[0][0],
        endTs: candles[candles.length - 1][0],
        initialCash: 10_000,
        startupCandleCount: 25,
        strategyId,
        parameters: {},
        validateRolling: true,
      });
    }
    seed += 1;
  }
  return { configs, candleMap };
}

describe("G2 cross-asset standardized backtest (ADR-0012)", () => {
  it("declares explicit cost and contract assumptions for all four asset classes", () => {
    for (const assetClass of assetClassSchema.options) {
      const model = costModelFor(assetClass);
      expect(model.assetClass).toBe(assetClass);
      expect(model.assumptions.length).toBeGreaterThan(0);
      expect(CROSS_ASSET_COST_MODELS[assetClass]).toBe(model);
    }
    expect(buildCrossAssetBacktestConfig(buildInputs().configs[0]).strategyVersion).toBe(
      "ring_score@1.0.0",
    );
  });

  it("enforces shift(1), no-leakage validation and identical hashes on repeat runs", () => {
    const { configs, candleMap } = buildInputs();
    const report = crossAssetSuiteReportSchema.parse(
      runCrossAssetSuite(configs, candleMap, 1_800_000_000_000),
    );

    expect(report.runs).toHaveLength(12);
    expect(report.reproducibility.deterministic).toBe(true);
    expect(report.reproducibility.allHashesMatch).toBe(true);
    expect(report.reproducibility.mismatchedRunIds).toEqual([]);

    for (const run of report.runs) {
      expect(run.reportHash).toMatch(/^[0-9a-f]{8}$/);
      expect(run.candleCount).toBe(90);
      expect(run.validation?.noLeakage).toBe(true);
      expect(run.metrics.tradeCount).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(run.metrics.totalReturnPct)).toBe(true);
      expect(Number.isFinite(run.metrics.maxDrawdownPct)).toBe(true);
      expect(run.limitations.length).toBeGreaterThan(0);
    }

    const single = configs[0];
    const candles =
      candleMap[`${single.assetClass}:${single.source}:${single.symbol}:${single.interval}`];
    const first = runCrossAssetBacktest(single, candles);
    const second = runCrossAssetBacktest(single, candles);
    expect(first).toEqual(second);
    expect(first.reportHash).toBe(second.reportHash);
  });
});
