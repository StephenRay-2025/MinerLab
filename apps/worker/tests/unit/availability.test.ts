import { describe, expect, it } from "vitest";
import {
  ACTIVE_COLLECTION_TARGETS,
  SOURCE_AVAILABILITY,
  activeCollectionTargets,
  blockedSources,
} from "../../src/providers/availability";
import { DEFAULT_TARGETS } from "../../src/scheduler/market-cron";

describe("strategy A edge availability policy", () => {
  it("enables only DEX Screener as a single low-frequency serial target", () => {
    expect(ACTIVE_COLLECTION_TARGETS).toHaveLength(1);
    expect(ACTIVE_COLLECTION_TARGETS[0]).toMatchObject({ source: "dex_screener", symbol: "SOL" });
    expect(DEFAULT_TARGETS).toEqual(activeCollectionTargets());
    // 返回副本，避免调用方误改共享常量。
    const copy = activeCollectionTargets();
    copy[0].symbol = "MUTATED";
    expect(ACTIVE_COLLECTION_TARGETS[0].symbol).toBe("SOL");
  });

  it("declares all four blocked sources with stable reason codes", () => {
    const blocked = blockedSources();
    expect(blocked.map((b) => b.source).sort()).toEqual([
      "binance",
      "bitget",
      "geckoterminal",
      "solana_rpc",
    ]);
    expect(blocked.find((b) => b.source === "geckoterminal")?.reasonCode).toBe(
      "UPSTREAM_RATE_LIMIT",
    );
    expect(
      blocked
        .filter((b) => b.reasonCode === "UPSTREAM_IP_BLOCKED")
        .map((b) => b.source)
        .sort(),
    ).toEqual(["binance", "bitget", "solana_rpc"]);
    expect(SOURCE_AVAILABILITY).toHaveLength(5);
  });
});
