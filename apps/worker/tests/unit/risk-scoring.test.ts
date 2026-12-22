import { worseVerdict, type RiskInput, type Rule } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, DEFAULT_RULE_VERSION } from "../../src/risk/default-rules";
import { parseCexRisk } from "../../src/risk/cex-collector";
import { parseSolanaRisk } from "../../src/risk/solana-collector";
import { scoreRisk } from "../../src/risk/scoring";

const NOW = 4_000_000;
const solanaRules = DEFAULT_RULES.filter((r) => r.scope === "solana");
const cexRules = DEFAULT_RULES.filter((r) => r.scope === "cex");

function riskInput(
  observations: RiskInput["observations"],
  scope: "solana" | "cex" = "solana",
): RiskInput {
  return { tokenId: `${scope}:test`, scope, observations, observedAt: NOW };
}

describe("verdict ordering", () => {
  it("REJECT > WARNING > PASS, UNKNOWN absorbs", () => {
    expect(worseVerdict("PASS", "WARNING")).toBe("WARNING");
    expect(worseVerdict("WARNING", "REJECT")).toBe("REJECT");
    expect(worseVerdict("PASS", "UNKNOWN")).toBe("UNKNOWN");
  });
});

describe("pure scoring engine", () => {
  it("returns REJECT when authority is active, overriding a low score", () => {
    const input = riskInput({
      mint_authority_active: true,
      freeze_authority_active: false,
      supply: 1_000_000,
      top10_concentration: 0.1,
      liquidity_usd: 100000,
    });
    const result = scoreRisk(input, solanaRules, DEFAULT_RULE_VERSION);
    expect(result.verdict).toBe("REJECT");
    expect(result.evidence.find((e) => e.code === "mint_authority_active")?.state).toBe("OBSERVED");
  });

  it("never marks missing critical observations as PASS", () => {
    const input = riskInput({ supply: 1_000_000 }); // authority 缺失
    const result = scoreRisk(input, solanaRules, DEFAULT_RULE_VERSION);
    expect(result.verdict).not.toBe("PASS");
    expect(result.evidence.filter((e) => e.state === "MISSING").length).toBeGreaterThan(0);
  });

  it("records LP lock as not_checked and does not infer safety", () => {
    const input = riskInput({
      mint_authority_active: false,
      freeze_authority_active: false,
      supply: 1_000_000,
      top10_concentration: 0.2,
      liquidity_usd: 100000,
    });
    const result = scoreRisk(input, solanaRules, DEFAULT_RULE_VERSION);
    expect(result.notChecked).toContain("lp_lock_status");
    expect(result.evidence.find((e) => e.code === "lp_lock_status")?.state).toBe("NOT_CHECKED");
  });

  it("is reproducible: same input and rules produce identical verdict, score and evidence", () => {
    const input = riskInput({
      mint_authority_active: false,
      freeze_authority_active: false,
      supply: 1_000_000,
      top10_concentration: 0.7,
      liquidity_usd: 1000,
    });
    const a = scoreRisk(input, solanaRules, DEFAULT_RULE_VERSION);
    const b = scoreRisk(input, solanaRules, DEFAULT_RULE_VERSION);
    expect(a.verdict).toBe(b.verdict);
    expect(a.score).toBe(b.score);
    expect(a.evidence).toEqual(b.evidence);
    // 集中度与低流动性触发 WARNING，但 LP 锁 NOT_CHECKED 使 UNKNOWN 吸收，
    // 符合「缺失数据不推断安全」的保守语义。
    expect(a.verdict).toBe("UNKNOWN");
  });

  it("hard-rejects CEX when trading status is not TRADING", () => {
    const input = riskInput({ cex_trading_status: "HALTED", cex_spread: 0.001 }, "cex");
    const result = scoreRisk(input, cexRules, DEFAULT_RULE_VERSION);
    expect(result.verdict).toBe("REJECT");
  });

  it("respects a custom rule version and disabled rules", () => {
    const custom: Rule[] = [
      {
        ...DEFAULT_RULES[0],
        version: "v-custom",
        enabled: true,
        hardReject: false,
        severity: "WARNING",
      },
    ];
    const input = riskInput({ mint_authority_active: true });
    const result = scoreRisk(input, custom, "v-custom");
    expect(result.verdict).toBe("WARNING");
    expect(result.ruleVersion).toBe("v-custom");
  });
});

describe("risk collectors (pure parsing)", () => {
  it("parses Solana mint authority and concentration", () => {
    const input = parseSolanaRisk(
      {
        jsonrpc: "2.0",
        result: {
          value: {
            mintAuthority: "AuthAddr",
            freezeAuthority: null,
            supply: "1000000000",
            decimals: 9,
          },
        },
      },
      {
        jsonrpc: "2.0",
        result: {
          value: [
            { address: "a", amount: 600000000, decimals: 9, uiAmount: 0.6 },
            { address: "b", amount: 200000000, decimals: 9, uiAmount: 0.2 },
          ],
        },
      },
      { mint: "mint1", liquidityUsd: 20000, observedAt: NOW },
    );
    expect(input.observations.mint_authority_active).toBe(true);
    expect(input.observations.freeze_authority_active).toBe(false);
    expect(input.observations.top10_concentration).toBeCloseTo(0.8, 5);
  });

  it("parses CEX spread and status", () => {
    const input = parseCexRisk(
      {
        symbol: "BTCUSDT",
        bidPrice: "100",
        askPrice: "101",
        quoteVolume: "10000",
        priceChangePercent: "2",
        closeTime: NOW,
      },
      { bids: [["100", "10"]], asks: [["101", "10"]] },
      { base: "BTC", quote: "USDT", observedAt: NOW },
    );
    expect(input.observations.cex_trading_status).toBe("TRADING");
    expect(typeof input.observations.cex_spread).toBe("number");
  });

  it("omits observations when sources are unavailable, never guessing safe", () => {
    const input = parseSolanaRisk(null, null, { mint: "mint1", observedAt: NOW });
    expect(Object.keys(input.observations).length).toBe(0);
  });
});
