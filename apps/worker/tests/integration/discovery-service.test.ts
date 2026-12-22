import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { getCursor } from "../../src/repositories/discovery";
import {
  commitCursor,
  processDiscoveryCandidates,
  type DiscoveryResult,
} from "../../src/services/discovery-service";
import type { DiscoveryCandidate } from "@memelab/contracts";

const NOW = 3_000_000;

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM token_pool"),
    env.DB.prepare("DELETE FROM lifecycle_event"),
    env.DB.prepare("DELETE FROM pool"),
    env.DB.prepare("DELETE FROM token"),
    env.DB.prepare("DELETE FROM discovery_cursor"),
  ]);
}

function candidate(overrides: Partial<DiscoveryCandidate> = {}): DiscoveryCandidate {
  return {
    scope: "cex",
    symbol: "BTC",
    name: null,
    mint: null,
    decimals: null,
    pool: {
      address: "BTCUSDT",
      dex: "binance",
      program_id: null,
      quote_symbol: "USDT",
      liquidity_usd: 100000,
    },
    source: "binance",
    ...overrides,
  };
}

describe("discovery service (real D1)", () => {
  beforeEach(async () => {
    await reset();
  });

  it("deduplicates repeated candidates and writes lifecycle events", async () => {
    const result = await processDiscoveryCandidates([candidate(), candidate(), candidate()], {
      db: env.DB,
      now: () => NOW,
    });
    expect(result).toMatchObject({ tokensNew: 1, poolsNew: 1, duplicates: 2 });

    const tokens = await env.DB.prepare("SELECT COUNT(*) AS n FROM token").first<{ n: number }>();
    const pools = await env.DB.prepare("SELECT COUNT(*) AS n FROM pool").first<{ n: number }>();
    expect(tokens?.n).toBe(1);
    expect(pools?.n).toBe(1);

    const events = await env.DB.prepare(
      "SELECT event_type FROM lifecycle_event WHERE entity_type = 'token'",
    ).all<{ event_type: string }>();
    expect(events.results?.map((e) => e.event_type)).toContain("DISCOVERED");
  });

  it("links one token to multiple pools and marks the highest-liquidity pool primary", async () => {
    const base = candidate({
      symbol: "SOL",
      mint: "So11111111111111111111111111111111111111112",
      scope: "solana",
      source: "geckoterminal",
    });
    await processDiscoveryCandidates(
      [
        {
          ...base,
          pool: {
            address: "poolA",
            dex: "raydium",
            program_id: "p1",
            quote_symbol: "USDC",
            liquidity_usd: 1000,
          },
        },
        {
          ...base,
          pool: {
            address: "poolB",
            dex: "orca",
            program_id: "p2",
            quote_symbol: "USDC",
            liquidity_usd: 50000,
          },
        },
      ],
      { db: env.DB, now: () => NOW },
    );

    const tokenId = "solana:So11111111111111111111111111111111111111112";
    const links = await env.DB.prepare(
      "SELECT pool_id, is_primary FROM token_pool WHERE token_id = ?",
    )
      .bind(tokenId)
      .all<{ pool_id: string; is_primary: number }>();
    expect(links.results).toHaveLength(2);
    const primary = links.results?.find((l) => l.is_primary === 1);
    expect(primary?.pool_id).toBe("poolB@orca");
  });

  it("advances cursor only forward and supports resume", async () => {
    expect(await commitCursor(env.DB, "solana_rpc", "slot", 100, NOW)).toBe(true);
    expect(await commitCursor(env.DB, "solana_rpc", "slot", 90, NOW)).toBe(false);
    expect(await commitCursor(env.DB, "solana_rpc", "slot", 150, NOW)).toBe(true);
    const cursor = await getCursor(env.DB, "solana_rpc");
    expect(cursor?.cursor_value).toBe("150");
  });

  it("reaps low-liquidity pools into INACTIVE with lifecycle records", async () => {
    await processDiscoveryCandidates(
      [
        candidate({
          symbol: "RUG",
          pool: {
            address: "rugpool",
            dex: "binance",
            program_id: null,
            quote_symbol: "USDT",
            liquidity_usd: 100,
          },
        }),
        candidate({
          symbol: "GOOD",
          pool: {
            address: "goodpool",
            dex: "binance",
            program_id: null,
            quote_symbol: "USDT",
            liquidity_usd: 100000,
          },
        }),
      ],
      { db: env.DB, now: () => NOW, reap: false },
    );
    const result: DiscoveryResult = await processDiscoveryCandidates([], {
      db: env.DB,
      now: () => NOW + 1,
      reap: true,
    });
    expect(result.archived).toBe(1);

    const rug = await env.DB.prepare("SELECT status FROM pool WHERE pool_id = ?")
      .bind("rugpool@binance")
      .first<{ status: string }>();
    const good = await env.DB.prepare("SELECT status FROM pool WHERE pool_id = ?")
      .bind("goodpool@binance")
      .first<{ status: string }>();
    expect(rug?.status).toBe("INACTIVE");
    expect(good?.status).toBe("ACTIVE");
  });

  it("preserves provenance=backfill on candidates", async () => {
    await processDiscoveryCandidates([candidate()], {
      db: env.DB,
      now: () => NOW,
      provenance: "backfill",
    });
    const token = await env.DB.prepare("SELECT provenance FROM token LIMIT 1").first<{
      provenance: string;
    }>();
    expect(token?.provenance).toBe("backfill");
  });
});
