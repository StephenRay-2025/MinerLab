import { assetClassSchema, strategyDescriptorSchema } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import type { OHLCV } from "@memelab/contracts";
import {
  getStrategy,
  listStrategies,
  registrySignature,
  resolvedParameters,
  runStrategiesParallel,
  strategiesForAssetClass,
} from "../../src/strategy/registry";

const CANDLES: OHLCV[] = Array.from({ length: 60 }, (_, i) => {
  const base = 100 + Math.sin(i / 5) * 8 + i * 0.3;
  const o = base;
  const c = base + Math.sin(i / 3) * 1.2;
  return [
    1_700_000_000_000 + i * 86_400_000,
    o,
    Math.max(o, c) + 1,
    Math.min(o, c) - 1,
    c,
    1000 + i * 10,
  ];
});

describe("G2 strategy registry framework (ADR-0012)", () => {
  it("registers 3 deterministic strategies covering all four asset classes", () => {
    const descriptors = listStrategies();
    expect(descriptors).toHaveLength(3);
    for (const d of descriptors) {
      expect(strategyDescriptorSchema.parse(d).deterministic).toBe(true);
      expect(d.explanationFields.length).toBeGreaterThan(0);
    }
    for (const assetClass of assetClassSchema.options) {
      expect(strategiesForAssetClass(assetClass)).toHaveLength(3);
    }
    expect(registrySignature()).toMatch(/^strat-[0-9a-f]{8}$/);
  });

  it("produces identical decisions and explanations for identical inputs and versions", () => {
    const ids = listStrategies().map((d) => d.id);
    for (const index of [25, 40, 55]) {
      const first = runStrategiesParallel(
        { candles: CANDLES, index, symbol: "BTC/USDT", assetClass: "crypto_perp" },
        ids,
      );
      const second = runStrategiesParallel(
        { candles: CANDLES, index, symbol: "BTC/USDT", assetClass: "crypto_perp" },
        ids,
      );
      expect(first).toEqual(second);
      expect(first).toHaveLength(3);
      for (const decision of first) {
        expect(decision.version).toBe(getStrategy(decision.strategyId).descriptor.version);
        expect(decision.explanation.factors.length).toBeGreaterThan(0);
        expect(decision.ts).toBe(CANDLES[index][0]);
      }
    }
  });

  it("never emits BUY when risk verdict is REJECT", () => {
    const ids = listStrategies().map((d) => d.id);
    for (let index = 25; index < CANDLES.length; index++) {
      const decisions = runStrategiesParallel(
        {
          candles: CANDLES,
          index,
          symbol: "AAPL",
          assetClass: "equity",
          riskVerdict: "REJECT",
        },
        ids,
      );
      expect(decisions.every((d) => d.action !== "BUY")).toBe(true);
    }
  });

  it("reads only candles up to index (no future data leakage)", () => {
    const mutated = [...CANDLES];
    mutated[30] = [mutated[30][0], 999, 1000, 998, 999, 99_999];
    const ids = listStrategies().map((d) => d.id);
    const before = runStrategiesParallel(
      { candles: CANDLES, index: 25, symbol: "ETH/USDT", assetClass: "crypto_spot" },
      ids,
    );
    const after = runStrategiesParallel(
      { candles: mutated, index: 25, symbol: "ETH/USDT", assetClass: "crypto_spot" },
      ids,
    );
    expect(after).toEqual(before);
  });

  it("merges default parameters with overrides deterministically", () => {
    const defaults = resolvedParameters("momentum_breakout");
    expect(defaults.lookback).toBe(20);
    expect(resolvedParameters("momentum_breakout", { lookback: 12 }).lookback).toBe(12);
    expect(registrySignature("momentum_breakout", { lookback: 12 })).not.toBe(
      registrySignature("momentum_breakout"),
    );
  });
});
