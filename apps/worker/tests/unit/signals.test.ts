import { DEFAULT_WEIGHTS, type FeatureSnapshot, type Ticker } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import {
  adaptCexFeatures,
  adaptSolanaFeatures,
  riskSafety,
} from "../../src/strategy/feature-adapter";
import { computeRingScore, normalizeIndicator } from "../../src/strategy/ring-score";
import { defaultStrategy } from "../../src/strategy/default-strategy";

const NOW = 5_000_000;

function snapshot(overrides: Partial<FeatureSnapshot> = {}): FeatureSnapshot {
  return {
    snapshotId: "snap1",
    tokenId: "cex:BTC/USDT",
    scope: "cex",
    timestamp: NOW,
    indicators: [
      { name: "price_momentum", value: 0.05, explain: "up 5%" },
      { name: "volume_trend", value: 0.6, explain: "high volume" },
      { name: "spread_quality", value: 0.9, explain: "tight spread" },
      { name: "risk_safety", value: 1, explain: "PASS" },
    ],
    riskVerdict: "PASS",
    sourceRefs: ["ticker:binance"],
    ...overrides,
  };
}

function ticker(overrides: Partial<Ticker> = {}): Ticker {
  return {
    symbol: "BTC/USDT",
    source: "binance",
    timestamp: NOW,
    open: 100,
    high: 110,
    low: 95,
    close: 105,
    last: 105,
    volume: 1000,
    quoteVolume: 100000,
    bid: 104.9,
    ask: 105.1,
    quality: "fresh",
    raw: null,
    ...overrides,
  };
}

describe("feature adapters", () => {
  it("adapts CEX ticker into indicators", () => {
    const s = adaptCexFeatures({
      tokenId: "cex:BTC/USDT",
      scope: "cex",
      ticker: ticker(),
      riskVerdict: "PASS",
      observedAt: NOW,
      previousPrice: 100,
    });
    expect(s.indicators.map((i) => i.name)).toContain("price_momentum");
    expect(s.indicators.map((i) => i.name)).toContain("spread_quality");
    expect(s.riskVerdict).toBe("PASS");
  });

  it("uses neutral spread for Solana (no order book)", () => {
    const s = adaptSolanaFeatures({
      tokenId: "solana:mint",
      scope: "solana",
      ticker: ticker(),
      riskVerdict: "WARNING",
      observedAt: NOW,
    });
    const spread = s.indicators.find((i) => i.name === "spread_quality");
    expect(spread?.value).toBe(0.5);
  });

  it("maps risk verdict conservatively", () => {
    expect(riskSafety("PASS")).toBe(1);
    expect(riskSafety("WARNING")).toBeLessThan(1);
    expect(riskSafety("REJECT")).toBe(0);
  });
});

describe("Ring Score & Confidence", () => {
  it("normalizes indicators deterministically", () => {
    expect(normalizeIndicator("price_momentum", 0)).toBe(50);
    expect(normalizeIndicator("price_momentum", 0.1)).toBe(100);
    expect(normalizeIndicator("risk_safety", 0)).toBe(0);
  });

  it("is reproducible and every component has an explanation", () => {
    const a = computeRingScore(snapshot(), DEFAULT_WEIGHTS);
    const b = computeRingScore(snapshot(), DEFAULT_WEIGHTS);
    expect(a.ringScore).toBe(b.ringScore);
    expect(a.confidence).toBe(b.confidence);
    expect(a.components.every((c) => c.explain.length > 0)).toBe(true);
  });

  it("confidence is bounded 0-1 and basis states it is NOT price probability", () => {
    const result = computeRingScore(snapshot(), DEFAULT_WEIGHTS);
    expect(result.confidence).toBeGreaterThanOrEqual(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
    expect(result.confidenceBasis).toContain("NOT probability of price rise");
  });

  it("lower confidence when evidence is sparse or risk UNKNOWN", () => {
    const full = computeRingScore(snapshot(), DEFAULT_WEIGHTS);
    const sparse = computeRingScore(
      snapshot({
        indicators: [{ name: "price_momentum", value: 0.05, explain: "up" }],
        riskVerdict: "UNKNOWN",
      }),
      DEFAULT_WEIGHTS,
    );
    expect(sparse.confidence).toBeLessThan(full.confidence);
  });
});

describe("three-stage strategy", () => {
  it("populateIndicators returns the snapshot indicators (contract)", () => {
    const s = snapshot();
    expect(defaultStrategy.populateIndicators(s)).toEqual(s.indicators);
  });

  it("entry signal generated when thresholds met", () => {
    const s = snapshot();
    const score = computeRingScore(s, DEFAULT_WEIGHTS);
    const entry = defaultStrategy.populateEntryTrend(
      s,
      score,
      DEFAULT_WEIGHTS.entryThreshold,
      DEFAULT_WEIGHTS.confidenceMin,
    );
    expect(entry).not.toBeNull();
    expect(entry?.action).toBe("BUY");
    expect(entry?.dedupeKey).toContain("BUY");
  });

  it("REJECT risk yields no entry signal", () => {
    const s = snapshot({ riskVerdict: "REJECT" });
    const score = computeRingScore(s, DEFAULT_WEIGHTS);
    const entry = defaultStrategy.populateEntryTrend(
      s,
      score,
      DEFAULT_WEIGHTS.entryThreshold,
      DEFAULT_WEIGHTS.confidenceMin,
    );
    expect(entry).toBeNull();
  });

  it("exit signal when score below exit threshold", () => {
    const s = snapshot({ indicators: [{ name: "risk_safety", value: 0, explain: "low" }] });
    const score = computeRingScore(s, DEFAULT_WEIGHTS);
    const exit = defaultStrategy.populateExitTrend(s, score, DEFAULT_WEIGHTS.exitThreshold);
    expect(exit?.action).toBe("SELL");
  });
});
