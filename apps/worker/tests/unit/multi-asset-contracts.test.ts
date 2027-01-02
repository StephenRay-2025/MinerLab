import {
  assetClassSchema,
  instrumentSpecSchema,
  normalizeInstrumentSymbol,
  SOURCE_ASSET_CLASS,
  sourceIdSchema,
} from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import {
  CRYPTO_PAIR_TARGETS,
  cryptoPairTargets,
  MULTI_ASSET_EGRESS_TARGETS,
  multiAssetEgressTargets,
  activeCollectionTargets,
  allEgressCollectionTargets,
} from "../../src/providers/availability";
import { providersByAssetClass } from "../../src/providers";

const REQUIRED_PAIRS = ["PRL/USDT", "PRL/BTC", "ETH/USDT", "QUANTUS/USDT"];

describe("G1 multi-asset contracts (ADR-0011)", () => {
  it("declares 16 sources across exactly 4 asset classes", () => {
    expect(sourceIdSchema.options).toHaveLength(16);
    expect(assetClassSchema.options).toEqual([
      "crypto_spot",
      "crypto_perp",
      "equity",
      "derivative",
    ]);
    for (const source of sourceIdSchema.options) {
      expect(SOURCE_ASSET_CLASS[source]).toBeDefined();
    }
    for (const assetClass of assetClassSchema.options) {
      expect(providersByAssetClass(assetClass).length).toBeGreaterThanOrEqual(2);
      for (const provider of providersByAssetClass(assetClass)) {
        expect(provider.describe.assetClass).toBe(assetClass);
        expect(SOURCE_ASSET_CLASS[provider.describe.id]).toBe(assetClass);
      }
    }
  });

  it("normalizes symbols without corrupting equity or option instrument names", () => {
    expect(normalizeInstrumentSymbol("prlusdt", "crypto_spot")).toBe("PRL/USDT");
    expect(normalizeInstrumentSymbol("btc/usdt", "crypto_perp")).toBe("BTC/USDT");
    expect(normalizeInstrumentSymbol("aapl", "equity")).toBe("AAPL");
    expect(normalizeInstrumentSymbol("btc-30dec26-48000-c", "derivative")).toBe(
      "BTC-30DEC26-48000-C",
    );
    expect(normalizeInstrumentSymbol("BTC-USD-261230-48000-C", "derivative")).toBe(
      "BTC-USD-261230-48000-C",
    );
  });

  it("requires compliance review flag on non-spot instrument specs", () => {
    const spec = instrumentSpecSchema.parse({
      symbol: "BTC-30DEC26-48000-C",
      assetClass: "derivative",
      base: "BTC",
      quote: "USD",
      expiry: "2026-12-30",
      strike: 48000,
      optionType: "call",
      contractMultiplier: 1,
      tickSize: 0.0001,
      settlementCurrency: "BTC",
      requiresComplianceReview: true,
    });
    expect(spec.requiresComplianceReview).toBe(true);
    expect(() =>
      instrumentSpecSchema.parse({
        symbol: "AAPL",
        assetClass: "equity",
        base: "AAPL",
        quote: "USD",
        requiresComplianceReview: "yes",
      }),
    ).toThrow();
  });

  it("includes all four requested crypto pairs and OP-2 converged egress targets", () => {
    const pairSymbols = new Set(CRYPTO_PAIR_TARGETS.map((t) => t.symbol));
    for (const pair of REQUIRED_PAIRS) {
      expect(pairSymbols.has(pair)).toBe(true);
    }
    // OP-2 收敛依据 Actions run 53311585081：derivative 两源持续失败，如实暂停该类出口采集。
    expect(new Set(MULTI_ASSET_EGRESS_TARGETS.map((t) => t.assetClass))).toEqual(
      new Set(["crypto_spot", "crypto_perp", "equity"]),
    );
    expect(activeCollectionTargets()).toEqual([]);
    expect(allEgressCollectionTargets().length).toBe(16);
    const copy = cryptoPairTargets();
    copy[0].symbol = "MUTATED";
    expect(CRYPTO_PAIR_TARGETS[0].symbol).toBe("PRL/USDT");
    expect(multiAssetEgressTargets().length).toBe(MULTI_ASSET_EGRESS_TARGETS.length);
  });
});
