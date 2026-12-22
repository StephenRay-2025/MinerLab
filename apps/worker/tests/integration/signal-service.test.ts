import { env } from "cloudflare:test";
import type { Ticker } from "@memelab/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import { getSignalTrace } from "../../src/repositories/signals";
import { runSignalPipeline } from "../../src/services/signal-service";

const NOW = 5_000_000;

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

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM signal_outcome"),
    env.DB.prepare("DELETE FROM signal"),
    env.DB.prepare("DELETE FROM reject_reason"),
    env.DB.prepare("DELETE FROM score_evaluation"),
    env.DB.prepare("DELETE FROM feature_snapshot"),
    env.DB.prepare("DELETE FROM strategy_version"),
  ]);
}

describe("signal pipeline (real D1)", () => {
  beforeEach(async () => {
    await reset();
  });

  it("persists snapshot, score, signal and shadow outcome with full trace", async () => {
    const result = await runSignalPipeline(
      {
        tokenId: "cex:BTC/USDT",
        scope: "cex",
        ticker: ticker(),
        riskVerdict: "PASS",
        previousPrice: 100,
      },
      { db: env.DB, now: () => NOW },
    );
    expect(result.signals.length).toBeGreaterThan(0);
    expect(result.shadowRecorded).toBe(true);

    const signalId = result.signals[0].signalId;
    const trace = await getSignalTrace(env.DB, signalId);
    expect(trace.signal).not.toBeNull();
    expect(trace.snapshot?.token_id).toBe("cex:BTC/USDT");
    expect(trace.score?.strategy_version).toBe("v0.5.0");

    const outcome = await env.DB.prepare("SELECT note FROM signal_outcome WHERE signal_id = ?")
      .bind(signalId)
      .first<{ note: string }>();
    expect(outcome?.note).toContain("Shadow run only");
  });

  it("REJECT tokens produce no signal and record risk_gate reject reason", async () => {
    const result = await runSignalPipeline(
      { tokenId: "cex:BTC/USDT", scope: "cex", ticker: ticker(), riskVerdict: "REJECT" },
      { db: env.DB, now: () => NOW },
    );
    expect(result.signals.length).toBe(0);
    expect(result.rejects.some((r) => r.stage === "risk_gate")).toBe(true);

    const signals = await env.DB.prepare("SELECT COUNT(*) AS n FROM signal").first<{ n: number }>();
    expect(signals?.n).toBe(0);
    const rejects = await env.DB.prepare("SELECT stage FROM reject_reason").all<{
      stage: string;
    }>();
    expect(rejects.results?.map((r) => r.stage)).toContain("risk_gate");
  });

  it("dedupe: same token+version BUY signal inserted once", async () => {
    const first = await runSignalPipeline(
      {
        tokenId: "cex:BTC/USDT",
        scope: "cex",
        ticker: ticker(),
        riskVerdict: "PASS",
        previousPrice: 100,
      },
      { db: env.DB, now: () => NOW },
    );
    const second = await runSignalPipeline(
      {
        tokenId: "cex:BTC/USDT",
        scope: "cex",
        ticker: ticker(),
        riskVerdict: "PASS",
        previousPrice: 100,
      },
      { db: env.DB, now: () => NOW + 1 },
    );
    expect(first.signals.some((s) => s.action === "BUY")).toBe(true);
    // 第二次的 BUY 因 dedupe_key 冲突被拒绝（可能仍有 SELL，取决于分数）。
    expect(second.rejects.some((r) => r.stage === "dedupe" || r.stage === "threshold")).toBe(true);

    const buys = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM signal WHERE action = 'BUY'",
    ).first<{ n: number }>();
    expect(buys?.n).toBe(1);
  });

  it("confirm gate rejection produces no signal and records confirm reason", async () => {
    const result = await runSignalPipeline(
      {
        tokenId: "cex:BTC/USDT",
        scope: "cex",
        ticker: ticker(),
        riskVerdict: "PASS",
        previousPrice: 100,
      },
      { db: env.DB, now: () => NOW, confirm: () => false },
    );
    expect(result.signals.length).toBe(0);
    expect(result.rejects.some((r) => r.stage === "confirm")).toBe(true);
  });

  it("reproducible: same inputs produce identical ring score and confidence", async () => {
    const a = await runSignalPipeline(
      {
        tokenId: "cex:BTC/USDT",
        scope: "cex",
        ticker: ticker(),
        riskVerdict: "PASS",
        previousPrice: 100,
      },
      { db: env.DB, now: () => NOW },
    );
    const b = await runSignalPipeline(
      {
        tokenId: "cex:BTC/USDT",
        scope: "cex",
        ticker: ticker(),
        riskVerdict: "PASS",
        previousPrice: 100,
      },
      { db: env.DB, now: () => NOW },
    );
    expect(a.ringScore).toBe(b.ringScore);
    expect(a.confidence).toBe(b.confidence);
  });
});
