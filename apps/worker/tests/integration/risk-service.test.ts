import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_RULES } from "../../src/risk/default-rules";
import {
  getActiveRuleSet,
  getEvaluationTrace,
  getRules,
  saveRuleSet,
} from "../../src/repositories/risk";
import { ensureDefaultRules, evaluateRisk } from "../../src/services/risk-service";
import { scoreRisk } from "../../src/risk/scoring";
import type { RiskInput } from "@memelab/contracts";

const NOW = 4_000_000;

function mockFetch(supply = "1000000000"): typeof fetch {
  return (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
    if (body.method === "getMint") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          result: { value: { mintAuthority: null, freezeAuthority: null, supply, decimals: 9 } },
        }),
        { status: 200 },
      );
    }
    if (body.method === "getTokenLargestAccounts") {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          result: { value: [{ address: "a", amount: 100000000, decimals: 9, uiAmount: 0.1 }] },
        }),
        { status: 200 },
      );
    }
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;
}

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM risk_evidence"),
    env.DB.prepare("DELETE FROM risk_evaluation"),
    env.DB.prepare("DELETE FROM not_checked"),
    env.DB.prepare("DELETE FROM rule"),
    env.DB.prepare("DELETE FROM rule_set"),
  ]);
}

describe("risk service (real D1)", () => {
  beforeEach(async () => {
    await reset();
  });

  it("loads default rules idempotently and supports version switching", async () => {
    await ensureDefaultRules(env.DB, NOW);
    await ensureDefaultRules(env.DB, NOW + 1); // 幂等
    const active = await getActiveRuleSet(env.DB, NOW + 2);
    expect(active?.version).toBe("v0.4.0");
    const rules = await getRules(env.DB, "v0.4.0");
    expect(rules.length).toBe(DEFAULT_RULES.length);

    // 发布更晚生效的新版本
    await saveRuleSet(
      env.DB,
      { version: "v-next", effectiveAt: NOW + 10, ruleCodes: ["mint_authority_active"] },
      [{ ...DEFAULT_RULES[0], version: "v-next" }],
    );
    expect((await getActiveRuleSet(env.DB, NOW + 5))?.version).toBe("v0.4.0");
    expect((await getActiveRuleSet(env.DB, NOW + 20))?.version).toBe("v-next");
  });

  it("persists evaluation with evidence and not_checked, traceable by id", async () => {
    const evaluation = await evaluateRisk(
      { scope: "solana", mint: "mint1", liquidityUsd: 20000 },
      { db: env.DB, fetch: mockFetch(), now: () => NOW },
    );
    expect(evaluation.verdict).toBe("UNKNOWN"); // authority 安全但 LP 锁未检测
    expect(evaluation.notChecked).toContain("lp_lock_status");

    const row = await env.DB.prepare("SELECT id FROM risk_evaluation LIMIT 1").first<{
      id: string;
    }>();
    expect(row).not.toBeNull();
    const trace = await getEvaluationTrace(env.DB, row!.id);
    expect(trace.evaluation?.rule_version).toBe("v0.4.0");
    expect(trace.evidence.length).toBeGreaterThan(0);
    expect(
      trace.evidence.some((e) => e.code === "lp_lock_status" && e.state === "NOT_CHECKED"),
    ).toBe(true);

    const nc = await env.DB.prepare("SELECT item FROM not_checked WHERE token_id = ?")
      .bind("solana:mint1")
      .all<{ item: string }>();
    expect(nc.results?.map((r) => r.item)).toContain("lp_lock_status");
  });

  it("missing observations never produce PASS even when persisted", async () => {
    const input: RiskInput = {
      tokenId: "solana:mint2",
      scope: "solana",
      observations: {}, // 全部缺失
      observedAt: NOW,
    };
    const evaluation = scoreRisk(
      input,
      DEFAULT_RULES.filter((r) => r.scope === "solana"),
      "v0.4.0",
    );
    expect(evaluation.verdict).not.toBe("PASS");

    const { saveEvaluation } = await import("../../src/repositories/risk");
    await saveEvaluation(env.DB, evaluation);
    const stored = await env.DB.prepare("SELECT verdict FROM risk_evaluation LIMIT 1").first<{
      verdict: string;
    }>();
    expect(stored?.verdict).not.toBe("PASS");
  });

  it("hard reject survives persistence with high score", async () => {
    const fetchReject = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { method?: string };
      if (body.method === "getMint") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            result: {
              value: {
                mintAuthority: "AuthAddr",
                freezeAuthority: "FreezeAddr",
                supply: "1000",
                decimals: 0,
              },
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", result: { value: [] } }), {
        status: 200,
      });
    }) as unknown as typeof fetch;

    const evaluation = await evaluateRisk(
      { scope: "solana", mint: "mint3" },
      { db: env.DB, fetch: fetchReject, now: () => NOW },
    );
    expect(evaluation.verdict).toBe("REJECT");
  });
});
