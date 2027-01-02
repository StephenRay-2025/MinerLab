import type { Ticker } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import {
  buildConservativeOrderBook,
  buildLiveCandles,
  CONSERVATIVE_DEPTH_RATIO,
  orderAmountForSignal,
} from "../../src/trading/paper-execution";

const ticker = (overrides: Partial<Ticker> = {}): Ticker => ({
  symbol: "ETH/USDT",
  source: "gateio",
  timestamp: 1_800_000_000_000,
  open: null,
  high: null,
  low: null,
  close: null,
  last: 2000,
  volume: 100,
  quoteVolume: 200_000,
  bid: 1999,
  ask: 2001,
  quality: "fresh",
  raw: null,
  ...overrides,
});

describe("buildConservativeOrderBook (ENG-4)", () => {
  it("uses published bid/ask and 1% of quote volume as conservative depth", () => {
    const t = ticker();
    const buy = buildConservativeOrderBook(t, "BUY", 10);
    expect(buy.basis).toBe("ticker_bid_ask");
    expect(buy.levels[0]?.[0]).toBe(2001);
    expect(buy.levels[0]?.[1]).toBeCloseTo((t.quoteVolume! * CONSERVATIVE_DEPTH_RATIO) / 2001);

    const sell = buildConservativeOrderBook(t, "SELL", 10);
    expect(sell.levels[0]?.[0]).toBe(1999);
  });

  it("falls back to explicit last-price slippage when bid/ask are absent", () => {
    const t = ticker({ bid: null, ask: null });
    const buy = buildConservativeOrderBook(t, "BUY", 50);
    expect(buy.basis).toBe("ticker_last_slippage");
    expect(buy.levels[0]?.[0]).toBeCloseTo(2000 * 1.005);
    const sell = buildConservativeOrderBook(t, "SELL", 50);
    expect(sell.levels[0]?.[0]).toBeCloseTo(2000 * 0.995);
  });

  it("never fabricates liquidity for invalid quality or missing quote volume", () => {
    expect(buildConservativeOrderBook(null, "BUY", 10).basis).toBe("unavailable");
    expect(buildConservativeOrderBook(ticker({ quality: "invalid" }), "BUY", 10).levels).toEqual(
      [],
    );
    expect(buildConservativeOrderBook(ticker({ quoteVolume: null }), "BUY", 10).basis).toBe(
      "unavailable",
    );
    expect(buildConservativeOrderBook(ticker({ last: 0 }), "BUY", 10).levels).toEqual([]);
  });
});

describe("buildLiveCandles (ENG-2)", () => {
  it("orders by timestamp ascending, dedupes equal timestamps and filters invalid ticks", () => {
    const base = 1_800_000_000_000;
    const input = [
      ticker({ timestamp: base + 60_000, last: 2020, volume: 12 }),
      ticker({ timestamp: base, last: 2000, volume: 10 }),
      ticker({ timestamp: base + 60_000, last: 2010, volume: 11 }),
      ticker({ timestamp: base + 120_000, last: 1990, quality: "invalid" }),
    ];
    const candles = buildLiveCandles(input);
    expect(candles).toHaveLength(2);
    expect(candles[0]).toEqual([base, 2000, 2000, 2000, 2000, 10]);
    expect(candles[1]).toEqual([base + 60_000, 2010, 2010, 2010, 2010, 11]);
  });

  it("caps the series length to the requested limit", () => {
    const base = 1_800_000_000_000;
    const input = Array.from({ length: 10 }, (_, i) =>
      ticker({ timestamp: base + i * 60_000, last: 2000 + i }),
    );
    expect(buildLiveCandles(input, 4)).toHaveLength(4);
  });
});

describe("orderAmountForSignal (ENG-1)", () => {
  it("caps BUY notional by cash fraction and max notional", () => {
    const out = orderAmountForSignal({
      side: "BUY",
      price: 100,
      cash: 10_000,
      positionAmount: 0,
      maxOrderNotional: 1000,
    });
    expect(out.reason).toBeNull();
    expect(out.amount).toBeCloseTo(10);
  });

  it("caps SELL by held position and rejects when no position", () => {
    expect(
      orderAmountForSignal({
        side: "SELL",
        price: 100,
        cash: 10_000,
        positionAmount: 5,
        maxOrderNotional: 1000,
      }).amount,
    ).toBeCloseTo(5);
    expect(
      orderAmountForSignal({
        side: "SELL",
        price: 100,
        cash: 10_000,
        positionAmount: 0,
        maxOrderNotional: 1000,
      }).reason,
    ).toBe("INSUFFICIENT_POSITION");
  });

  it("rejects invalid prices and zero cash", () => {
    expect(
      orderAmountForSignal({
        side: "BUY",
        price: 0,
        cash: 1000,
        positionAmount: 0,
        maxOrderNotional: 1000,
      }).reason,
    ).toBe("INVALID_ORDER_INPUT");
    expect(
      orderAmountForSignal({
        side: "BUY",
        price: 100,
        cash: 0,
        positionAmount: 0,
        maxOrderNotional: 1000,
      }).reason,
    ).toBe("INSUFFICIENT_CASH");
  });
});
