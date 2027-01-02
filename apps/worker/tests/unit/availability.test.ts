import { describe, expect, it } from "vitest";
import {
  ACTIVE_COLLECTION_TARGETS,
  EGRESS_COLLECTION_ENABLED,
  SOURCE_AVAILABILITY,
  activeCollectionTargets,
  blockedSources,
  egressCollectionTargets,
} from "../../src/providers/availability";
import { DEFAULT_TARGETS } from "../../src/scheduler/market-cron";

describe("strategy C converged availability policy (OP-2)", () => {
  it("disables edge collection targets after dex_screener rate limiting", () => {
    expect(ACTIVE_COLLECTION_TARGETS).toEqual([]);
    expect(DEFAULT_TARGETS).toEqual(activeCollectionTargets());
    expect(activeCollectionTargets()).toEqual([]);
  });

  it("declares blocked sources with stable reason codes including dex_screener", () => {
    const blocked = blockedSources();
    expect(blocked.map((b) => b.source).sort()).toEqual([
      "binance",
      "bitget",
      "dex_screener",
      "geckoterminal",
      "solana_rpc",
    ]);
    expect(blocked.find((b) => b.source === "geckoterminal")?.reasonCode).toBe(
      "UPSTREAM_RATE_LIMIT",
    );
    expect(blocked.find((b) => b.source === "dex_screener")?.reasonCode).toBe(
      "UPSTREAM_RATE_LIMIT",
    );
    expect(
      blocked
        .filter((b) => b.reasonCode === "UPSTREAM_IP_BLOCKED")
        .map((b) => b.source)
        .sort(),
    ).toEqual(["binance", "bitget", "solana_rpc"]);
    expect(SOURCE_AVAILABILITY).toHaveLength(5);
    expect(EGRESS_COLLECTION_ENABLED).toBe(true);
  });

  it("keeps only egress-proven HTTP 200 targets (Actions run 53311585081)", () => {
    const targets = egressCollectionTargets();
    expect(targets.map((t) => t.source).sort()).toEqual(["bitget", "solana_rpc"]);
    const converged = new Set(targets.map((t) => t.source));
    expect(converged).not.toContain("binance");
    expect(converged).not.toContain("geckoterminal");
    targets[0].symbol = "MUTATED";
    expect(egressCollectionTargets()[0].symbol).not.toBe("MUTATED");
  });
});
