import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markBlockedSources } from "../../src/repositories/market-data";
import { blockedSources } from "../../src/providers/availability";
import { runMarketCollection } from "../../src/scheduler/market-cron";

const NOW = Date.now();

function dexScreenerResponse(): Response {
  return new Response(
    JSON.stringify({
      schemaVersion: "1.0.0",
      pairs: [
        {
          baseToken: { symbol: "SOL", address: "So11111111111111111111111111111111111111112" },
          quoteToken: { symbol: "USD" },
          priceUsd: "150.25",
          priceChange: { h24: 3.2 },
          volume: { h24: 1_000_000 },
          liquidity: { usd: 500_000 },
          pairAddress: "test-pair",
          priceNative: "1.0",
        },
      ],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("strategy A market collection (real D1)", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM job_runs"),
      env.DB.prepare("DELETE FROM provider_call_log"),
      env.DB.prepare("DELETE FROM market_ticker"),
      env.DB.prepare("DELETE FROM incident_log"),
      env.DB.prepare("DELETE FROM circuit_breaker_state"),
      env.DB.prepare(
        "UPDATE source_status SET status = 'not_configured', last_checked_at = NULL, last_success_at = NULL, last_error_code = NULL",
      ),
    ]);
  });

  it("collects only DEX Screener on Worker and leaves egress sources to Actions", async () => {
    const fetchMock = vi.fn(async () => dexScreenerResponse());
    await runMarketCollection(env.DB, fetchMock, NOW);

    // 只调用一次（Worker 只承担边缘可用的 DEX Screener）。
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calls = await env.DB.prepare(
      "SELECT source, status FROM provider_call_log ORDER BY observed_at DESC",
    ).all<Record<string, unknown>>();
    expect(calls.results).toHaveLength(1);
    expect(calls.results?.[0]).toMatchObject({ source: "dex_screener", status: "success" });

    const sources = await env.DB.prepare(
      "SELECT source_id, status, last_error_code, last_success_at FROM source_status ORDER BY source_id",
    ).all<Record<string, unknown>>();
    const byId = new Map(sources.results?.map((r) => [String(r.source_id), r]));
    expect(byId.get("dex_screener")).toMatchObject({ status: "healthy", last_error_code: null });
    // 策略 C 下 Worker 不覆盖由 Actions 回推决定的源状态。
    for (const id of ["binance", "bitget", "geckoterminal", "solana_rpc"]) {
      expect(byId.get(id)).toMatchObject({ status: "not_configured", last_error_code: null });
    }

    const job = await env.DB.prepare(
      "SELECT status, error_code, metadata_json FROM job_runs ORDER BY started_at DESC LIMIT 1",
    ).first<Record<string, unknown>>();
    expect(job?.status).toBe("success");
    expect(JSON.parse(String(job?.metadata_json))).toMatchObject({
      succeeded: 1,
      failed: 0,
      targets: 1,
    });
  });

  it("honestly marks blocked sources down in strategy A fallback mode", async () => {
    await markBlockedSources(env.DB, blockedSources(), NOW);
    const sources = await env.DB.prepare(
      "SELECT source_id, status, last_error_code, last_success_at FROM source_status ORDER BY source_id",
    ).all<Record<string, unknown>>();
    const byId = new Map(sources.results?.map((r) => [String(r.source_id), r]));
    for (const id of ["binance", "bitget", "solana_rpc"]) {
      expect(byId.get(id)).toMatchObject({
        status: "down",
        last_error_code: "UPSTREAM_IP_BLOCKED",
      });
      expect(byId.get(id)?.last_success_at).toBeNull();
    }
    expect(byId.get("geckoterminal")).toMatchObject({
      status: "down",
      last_error_code: "UPSTREAM_RATE_LIMIT",
    });
  });
});
