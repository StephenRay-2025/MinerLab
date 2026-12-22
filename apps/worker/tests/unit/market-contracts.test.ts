import { assessQuality, normalizeSymbol, tickerSchema } from "@memelab/contracts";
import { describe, expect, it } from "vitest";

describe("market contracts", () => {
  it("normalizes common exchange symbol formats to BASE/QUOTE", () => {
    expect(normalizeSymbol("BTCUSDT")).toBe("BTC/USDT");
    expect(normalizeSymbol("btc-usdt")).toBe("BTC/USDT");
    expect(normalizeSymbol("ETH_USDT")).toBe("ETH/USDT");
    expect(normalizeSymbol("sol/usdc")).toBe("SOL/USDC");
    expect(normalizeSymbol("binance:BTCUSDT")).toBe("BTC/USDT");
    expect(normalizeSymbol("XYZ")).toBe("XYZ");
  });

  it("assesses freshness from timestamp age", () => {
    const now = 1_000_000;
    expect(assessQuality(now, now)).toBe("fresh");
    expect(assessQuality(now - 120_000, now)).toBe("stale");
    expect(assessQuality(now - 400_000, now)).toBe("invalid");
    expect(assessQuality(0, now)).toBe("invalid");
    expect(assessQuality(now + 10_000, now)).toBe("invalid");
  });

  it("rejects a ticker with an invalid quality value", () => {
    const result = tickerSchema.safeParse({
      symbol: "BTC/USDT",
      source: "binance",
      timestamp: 1,
      open: null,
      high: null,
      low: null,
      close: 1,
      last: 1,
      volume: null,
      quoteVolume: null,
      bid: null,
      ask: null,
      quality: "unknown",
      raw: null,
    });
    expect(result.success).toBe(false);
  });
});
