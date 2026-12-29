import { describe, expect, it, vi } from "vitest";
import { parseTicker as parseBinance } from "../../src/providers/binance";
import { parseTicker as parseBitget } from "../../src/providers/bitget";
import { parseTicker as parseDex } from "../../src/providers/dex-screener";
import { parseTicker as parseGecko } from "../../src/providers/geckoterminal";
import { parseTicker as parseSolana } from "../../src/providers/solana-rpc";
import {
  ExchangeNotAvailable,
  fetchJson,
  RateLimitExceeded,
  RateLimiter,
  RequestTimeout,
  sanitizeRaw,
} from "../../src/providers";

const NOW = 2_000_000;

describe("raw response sanitization", () => {
  it("redacts sensitive keys and truncates oversized values", () => {
    const raw = {
      lastPrice: "1.5",
      apiKey: "super-secret-value",
      nested: { Authorization: "Bearer token" },
      long: "x".repeat(500),
    };
    const text = sanitizeRaw(raw) ?? "";
    expect(text).toContain("[REDACTED]");
    expect(text).not.toContain("super-secret-value");
    expect(text).not.toContain("Bearer token");
    expect(text.length).toBeLessThanOrEqual(2000);
  });

  it("returns null for circular structures", () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(sanitizeRaw(circular)).toBeNull();
  });
});

describe("provider parsing", () => {
  it("parses Binance 24hr ticker into unified model", () => {
    const t = parseBinance(
      {
        symbol: "BTCUSDT",
        openPrice: "60000",
        highPrice: "61000",
        lowPrice: "59000",
        lastPrice: "60500",
        volume: "100",
        quoteVolume: "6000000",
        bidPrice: "60499",
        askPrice: "60501",
        closeTime: NOW,
      },
      NOW,
    );
    expect(t).toMatchObject({
      symbol: "BTC/USDT",
      source: "binance",
      last: 60500,
      quality: "fresh",
    });
  });

  it("parses Bitget ticker and unwraps code", () => {
    const t = parseBitget(
      {
        symbol: "ETHUSDT",
        lastPr: "3000",
        open: "2950",
        high: "3050",
        low: "2900",
        baseVolume: "500",
        quoteVolume: "1500000",
        bidPr: "2999",
        askPr: "3001",
        ts: String(NOW),
      },
      NOW,
    );
    expect(t).toMatchObject({ symbol: "ETH/USDT", source: "bitget", last: 3000 });
  });

  it("parses DEX Screener and GeckoTerminal tickers", () => {
    const dex = parseDex(
      {
        baseToken: { symbol: "WIF", address: "0xabc" },
        quoteToken: { symbol: "USDC" },
        priceUsd: "2.5",
        volume: { h24: 1000 },
        liquidity: { usd: 50000 },
        pairAddress: "0xpair",
        priceNative: "1",
      },
      NOW,
    );
    expect(dex).toMatchObject({ symbol: "WIF/USDC", source: "dex_screener", last: 2.5 });

    const gecko = parseGecko(
      {
        id: "pool1",
        attributes: {
          base_token_symbol: "BONK",
          quote_token_symbol: "SOL",
          price_usd: "0.00001",
          volume_usd: { h24: "900" },
          reserves_usd: "12000",
          pool_created_at: null,
        },
      },
      NOW,
    );
    expect(gecko).toMatchObject({ symbol: "BONK/SOL", source: "geckoterminal" });
  });

  it("parses Solana RPC supply into a connectivity ticker", () => {
    const mint = "So11111111111111111111111111111111111111112";
    const t = parseSolana(
      {
        jsonrpc: "2.0",
        id: 1,
        result: { value: { amount: "1000000000", decimals: 9, uiAmount: 1 } },
      },
      mint,
      NOW,
    );
    expect(t.source).toBe("solana_rpc");
    expect(t.last).toBe(1);
  });
});

describe("rate limiter", () => {
  const describeStub = {
    id: "binance" as const,
    displayName: "Binance",
    assetClass: "crypto_spot" as const,
    capabilities: { ticker: true, ohlcv: true, orderBook: true, trades: true },
    cost: { ticker: 1, ohlcv: 2, orderBook: 1, trades: 1 },
    costBudgetPerMinute: 5,
  };

  it("allows calls within budget and fails fast when exceeded", () => {
    const limiter = new RateLimiter(describeStub, { now: () => NOW });
    let state = { windowStart: NOW, cost: 0 };
    state = limiter.check(state, 3);
    expect(state.cost).toBe(3);
    expect(() => limiter.check(state, 3)).toThrow(RateLimitExceeded);
  });

  it("resets cost after the window expires", () => {
    const limiter = new RateLimiter(describeStub, { now: () => NOW + 61_000 });
    const state = limiter.check({ windowStart: NOW, cost: 5 }, 1);
    expect(state.cost).toBe(1);
  });
});

describe("fetchJson", () => {
  const options = {
    source: "binance",
    timeoutMs: 1000,
    maxAttempts: 3,
    backoffBaseMs: 1,
    now: () => NOW,
    sleep: vi.fn(async () => {}),
  };

  it("retries 5xx up to maxAttempts then throws", async () => {
    const fetchMock = vi.fn(async () => new Response("err", { status: 503 }));
    await expect(fetchJson<unknown>("http://x", fetchMock, options)).rejects.toBeInstanceOf(
      ExchangeNotAvailable,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("fails fast on 429 without retry", async () => {
    const fetchMock = vi.fn(async () => new Response("rate", { status: 429 }));
    await expect(fetchJson<unknown>("http://x", fetchMock, options)).rejects.toBeInstanceOf(
      RateLimitExceeded,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts on timeout and retries", async () => {
    const fetchMock = vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    );
    await expect(fetchJson<unknown>("http://x", fetchMock, options)).rejects.toBeInstanceOf(
      RequestTimeout,
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
