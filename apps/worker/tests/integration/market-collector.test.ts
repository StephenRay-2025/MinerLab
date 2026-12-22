import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLatestTicker } from "../../src/repositories/market-data";
import { collectTickers } from "../../src/services/market-collector";

const NOW = 2_000_000;

function binanceTickerResponse(symbol: string): Response {
  return new Response(
    JSON.stringify({
      symbol,
      openPrice: "1",
      highPrice: "2",
      lowPrice: "0.5",
      lastPrice: "1.5",
      volume: "1000",
      quoteVolume: "1500",
      bidPrice: "1.49",
      askPrice: "1.51",
      closeTime: NOW,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

async function resetMarketTables(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM market_ticker"),
    env.DB.prepare("DELETE FROM provider_call_log"),
    env.DB.prepare(
      "UPDATE source_status SET status = 'not_configured', last_checked_at = NULL, last_success_at = NULL, last_error_code = NULL",
    ),
  ]);
}

describe("market collection (real D1)", () => {
  beforeEach(async () => {
    await resetMarketTables();
  });

  it("persists a valid ticker, call log and upgrades source health", async () => {
    const fetchMock = vi.fn(async () => binanceTickerResponse("BTCUSDT"));
    const results = await collectTickers({
      db: env.DB,
      fetch: fetchMock,
      now: () => NOW,
      targets: [{ source: "binance", symbol: "BTC/USDT" }],
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ source: "binance", ok: true });
    expect(results[0].ticker?.symbol).toBe("BTC/USDT");

    const stored = await getLatestTicker(env.DB, "BTC/USDT", "binance");
    expect(stored).toMatchObject({ last: 1.5, quality: "fresh", source: "binance" });

    const call = await env.DB.prepare(
      "SELECT status, method, cost FROM provider_call_log WHERE source = 'binance' ORDER BY observed_at DESC LIMIT 1",
    ).first<{ status: string; method: string; cost: number }>();
    expect(call).toMatchObject({ status: "success", method: "fetchTicker", cost: 1 });

    const source = await env.DB.prepare(
      "SELECT status, last_success_at FROM source_status WHERE source_id = 'binance'",
    ).first<{ status: string; last_success_at: number }>();
    expect(source?.status).toBe("healthy");
    expect(Number(source?.last_success_at)).toBe(NOW);
  });

  it("isolates a failing source and marks it down without fabricating data", async () => {
    const fetchMock = vi.fn(async () => new Response("rate", { status: 429 }));
    const results = await collectTickers({
      db: env.DB,
      fetch: fetchMock,
      now: () => NOW,
      targets: [{ source: "bitget", symbol: "BTC/USDT" }],
    });

    expect(results[0]).toMatchObject({ ok: false, errorCode: "RATE_LIMIT_EXCEEDED" });
    expect(results[0].ticker).toBeNull();

    const stored = await getLatestTicker(env.DB, "BTC/USDT", "bitget");
    expect(stored).toBeNull();

    const source = await env.DB.prepare(
      "SELECT status, last_error_code FROM source_status WHERE source_id = 'bitget'",
    ).first<{ status: string; last_error_code: string }>();
    expect(source?.status).toBe("down");
    expect(source?.last_error_code).toBe("RATE_LIMIT_EXCEEDED");
  });

  it("skips invalid-quality tickers and does not persist them", async () => {
    const stale = binanceTickerResponse("ETHUSDT");
    const body = (await stale.json()) as Record<string, unknown>;
    body.closeTime = NOW - 400_000; // 超出 stale 阈值 -> invalid
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));

    const results = await collectTickers({
      db: env.DB,
      fetch: fetchMock,
      now: () => NOW,
      targets: [{ source: "binance", symbol: "ETH/USDT" }],
    });

    expect(results[0]).toMatchObject({ ok: false, errorCode: "INVALID_QUALITY" });
    expect(await getLatestTicker(env.DB, "ETH/USDT", "binance")).toBeNull();
  });

  it("continues other sources when one fails", async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("api.binance.com")) return binanceTickerResponse("BTCUSDT");
      return new Response("err", { status: 500 });
    });
    const results = await collectTickers({
      db: env.DB,
      fetch: fetchMock,
      now: () => NOW,
      targets: [
        { source: "binance", symbol: "BTC/USDT" },
        { source: "bitget", symbol: "BTC/USDT" },
      ],
    });

    expect(results[0].ok).toBe(true);
    expect(results[1].ok).toBe(false);
    expect(await getLatestTicker(env.DB, "BTC/USDT", "binance")).not.toBeNull();
  });
});
