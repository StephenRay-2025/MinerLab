import { describe, expect, it } from "vitest";
import { baseSymbolOf, candidatesFromTickerRows } from "../../src/discovery/ticker-fallback";

describe("ticker fallback candidates (OP-3)", () => {
  it("extracts base symbols from spot, perp and equity tickers", () => {
    expect(baseSymbolOf("ETH/USDT")).toBe("ETH");
    expect(baseSymbolOf("BTC-USDT-SWAP")).toBe("BTC");
    expect(baseSymbolOf("AAPL")).toBe("AAPL");
    expect(baseSymbolOf("  ")).toBeNull();
  });

  it("builds conservative deduped candidates with published quote volume only", () => {
    const rows = [
      { symbol: "ETH/USDT", source: "gateio", quote_volume: 120_000 },
      { symbol: "ETH/USDT", source: "gateio", quote_volume: 120_000 },
      { symbol: "ETH/USDT", source: "mexc", quote_volume: null },
      { symbol: "AAPL", source: "cnbc_quote", quote_volume: 0 },
    ];
    const candidates = candidatesFromTickerRows(rows);
    expect(candidates).toHaveLength(3);
    expect(candidates[0]).toMatchObject({
      scope: "cex",
      symbol: "ETH",
      source: "gateio",
      pool: {
        address: "ETH/USDT:USDT",
        dex: "gateio",
        quote_symbol: "USDT",
        liquidity_usd: 120_000,
      },
    });
    expect(candidates[1].pool?.liquidity_usd).toBeNull();
    expect(candidates[2]?.symbol).toBe("AAPL");
  });
});
