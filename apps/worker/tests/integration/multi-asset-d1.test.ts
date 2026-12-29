import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectTickers } from "../../src/services/market-collector";
import { buildSigningString, computeHmacSha256 } from "../../src/trigger/signature";

const NOW = 1_800_000_000_000;
const SECRET = "test-trigger-secret-0123456789";
const INGEST_PATH = "/api/internal/ingest";
const BASE = "http://local.test";

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

async function signedIngest(body: string) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await computeHmacSha256(
    SECRET,
    buildSigningString(Number(timestamp), "POST", INGEST_PATH, body),
  );
  return SELF.fetch(`${BASE}${INGEST_PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-MemeLab-Timestamp": timestamp,
      "X-MemeLab-Nonce": crypto.randomUUID(),
      "X-MemeLab-Signature": signature,
    },
    body,
  });
}

describe("G1 multi-asset persistence (real D1)", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM task_lease"),
      env.DB.prepare("DELETE FROM provider_call_log"),
      env.DB.prepare("DELETE FROM market_ticker"),
      env.DB.prepare(
        "UPDATE source_status SET status = 'not_configured', last_checked_at = NULL, last_success_at = NULL, last_error_code = NULL",
      ),
    ]);
  });

  it("applies migration 0009 schema: asset_class columns, 13 sources, instrument_spec", async () => {
    const cols = await env.DB.prepare("PRAGMA table_info(market_ticker)").all<{
      name: string;
    }>();
    expect(cols.results?.map((c) => c.name)).toContain("asset_class");

    const status = await env.DB.prepare(
      "SELECT COUNT(*) AS total, COUNT(DISTINCT asset_class) AS classes FROM source_status",
    ).first<{ total: number; classes: number }>();
    expect(Number(status?.total)).toBe(16);
    expect(Number(status?.classes)).toBe(4);

    const specInsert = await env.DB.prepare(
      `INSERT INTO instrument_spec (symbol, asset_class, base, quote, strike, option_type, requires_compliance_review, updated_at)
       VALUES ('BTC-30DEC26-48000-C', 'derivative', 'BTC', 'USD', 48000, 'call', 1, ?)`,
    )
      .bind(NOW)
      .run();
    expect(specInsert.success).toBe(true);
  });

  it("collects four asset classes into real D1 with honest asset_class labels", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("gateio.ws")) {
        return jsonResponse([
          {
            currency_pair: "PRL_USDT",
            last: "0.05378",
            highest_bid: "0.05363",
            lowest_ask: "0.05373",
            base_volume: "3983621",
            quote_volume: "205223.97561",
            high_24h: "0.05467",
            low_24h: "0.04834",
          },
        ]);
      }
      if (url.includes("fapi.binance.com")) {
        return jsonResponse({
          symbol: "BTCUSDT",
          openPrice: "47944.60",
          highPrice: "49299.90",
          lowPrice: "47916.70",
          lastPrice: "48489.30",
          volume: "194543.649",
          quoteVolume: "9463206954.16",
          closeTime: NOW,
        });
      }
      if (url.includes("query2.finance.yahoo.com")) {
        return jsonResponse({
          chart: {
            result: [
              {
                meta: {
                  symbol: "AAPL",
                  instrumentType: "EQUITY",
                  regularMarketPrice: 343.76,
                  regularMarketTime: NOW / 1000,
                  regularMarketVolume: 22678170,
                  currency: "USD",
                },
              },
            ],
            error: null,
          },
        });
      }
      if (url.includes("deribit.com")) {
        return jsonResponse({
          jsonrpc: "2.0",
          result: {
            timestamp: NOW,
            state: "open",
            instrument_name: "BTC-30DEC26-48000-C",
            last_price: 0.018,
            mark_price: 0.0174,
            best_bid_price: 0.017,
            best_ask_price: 0.018,
            open_interest: 12.5,
            stats: { high: 0.02, low: 0.015, volume: 50.1 },
          },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const results = await collectTickers({
      db: env.DB,
      fetch: fetchMock,
      now: () => NOW,
      targets: [
        { source: "gateio", symbol: "PRL/USDT", assetClass: "crypto_spot" },
        { source: "binance_futures", symbol: "BTC/USDT", assetClass: "crypto_perp" },
        { source: "yahoo_finance", symbol: "AAPL", assetClass: "equity" },
        { source: "deribit", symbol: "BTC-30DEC26-48000-C", assetClass: "derivative" },
      ],
    });

    expect(results.every((r) => r.ok)).toBe(true);
    const rows = await env.DB.prepare(
      "SELECT source, symbol, asset_class, last FROM market_ticker ORDER BY source",
    ).all<Record<string, unknown>>();
    expect(rows.results).toHaveLength(4);
    expect(rows.results?.map((r) => r.asset_class).sort()).toEqual([
      "crypto_perp",
      "crypto_spot",
      "derivative",
      "equity",
    ]);
    const calls = await env.DB.prepare(
      "SELECT source, asset_class, status FROM provider_call_log ORDER BY source",
    ).all<Record<string, unknown>>();
    expect(calls.results?.every((r) => r.status === "success")).toBe(true);
    const sources = await env.DB.prepare(
      "SELECT source_id, status FROM source_status WHERE status = 'healthy'",
    ).all<Record<string, unknown>>();
    expect(sources.results?.map((r) => r.source_id).sort()).toEqual([
      "binance_futures",
      "deribit",
      "gateio",
      "yahoo_finance",
    ]);
  });

  it("accepts signed derivative ingest and persists its asset_class", async () => {
    const body = JSON.stringify({
      kind: "ticker",
      source: "okx_options",
      symbol: "BTC-USD-261230-48000-C",
      observedAt: NOW,
      cost: 1,
      durationMs: 120,
      ticker: {
        symbol: "BTC-USD-261230-48000-C",
        source: "okx_options",
        assetClass: "derivative",
        timestamp: NOW,
        open: 0.014,
        high: 0.018,
        low: 0.013,
        close: 0.0155,
        last: 0.0155,
        volume: 2528,
        quoteVolume: null,
        bid: 0.015,
        ask: 0.016,
        quality: "fresh",
        raw: null,
      },
      errorCode: null,
    });
    const res = await signedIngest(body);
    expect(res.status).toBe(200);
    const row = await env.DB.prepare(
      "SELECT asset_class, last FROM market_ticker WHERE source = 'okx_options'",
    ).first<Record<string, unknown>>();
    expect(row).toMatchObject({ asset_class: "derivative", last: 0.0155 });
    const source = await env.DB.prepare(
      "SELECT status FROM source_status WHERE source_id = 'okx_options'",
    ).first<Record<string, unknown>>();
    expect(source).toMatchObject({ status: "healthy" });
  });
});
