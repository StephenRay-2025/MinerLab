import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Ticker } from "@memelab/contracts";
import { insertTicker } from "../../src/repositories/market-data";
import { runDiscovery, DISCOVERY_JOB } from "../../src/scheduler/discovery-cron";
import { runMarketCollection, MARKET_JOB } from "../../src/scheduler/market-cron";

const NOW = 1_800_000_000_000;
const failingFetch: typeof fetch = async () => {
  throw new Error("UPSTREAM_BLOCKED");
};

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM lifecycle_event"),
    env.DB.prepare("DELETE FROM token_pool"),
    env.DB.prepare("DELETE FROM pool"),
    env.DB.prepare("DELETE FROM token"),
    env.DB.prepare("DELETE FROM discovery_cursor"),
    env.DB.prepare("DELETE FROM market_ticker"),
    env.DB.prepare("DELETE FROM job_runs"),
  ]);
}

async function seedTicker(symbol: string, source: Ticker["source"]): Promise<void> {
  await insertTicker(
    env.DB,
    {
      symbol,
      source,
      timestamp: NOW,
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
    },
    NOW,
  );
}

beforeEach(reset);

describe("OP-2/OP-3 convergence (real D1)", () => {
  it("falls back to fresh tickers for discovery when all upstream discovery sources fail", async () => {
    await seedTicker("ETH/USDT", "gateio");
    await seedTicker("AAPL", "cnbc_quote");

    await runDiscovery(env.DB, failingFetch, NOW);

    const tokens = await env.DB.prepare(
      "SELECT token_id, symbol, status FROM token ORDER BY token_id",
    ).all<{ token_id: string; symbol: string; status: string }>();
    expect(tokens.results?.map((t) => t.symbol).sort()).toEqual(["AAPL", "ETH"]);

    const run = await env.DB.prepare(
      "SELECT status, error_code, metadata_json FROM job_runs WHERE job_name = ?",
    )
      .bind(DISCOVERY_JOB)
      .first<{ status: string; error_code: string | null; metadata_json: string }>();
    expect(run?.status).toBe("success");
    expect(run?.error_code).toBeNull();
    expect(JSON.parse(run?.metadata_json ?? "{}").ticker_fallback).toBe(2);
  });

  it("marks empty edge target list as EGRESS_ONLY success instead of ALL_SOURCES_FAILED", async () => {
    await runMarketCollection(env.DB, failingFetch, NOW);
    const run = await env.DB.prepare(
      "SELECT status, error_code, metadata_json FROM job_runs WHERE job_name = ?",
    )
      .bind(MARKET_JOB)
      .first<{ status: string; error_code: string | null; metadata_json: string }>();
    expect(run?.status).toBe("success");
    expect(run?.error_code).toBeNull();
    expect(JSON.parse(run?.metadata_json ?? "{}").mode).toBe("EGRESS_ONLY");
  });
});
