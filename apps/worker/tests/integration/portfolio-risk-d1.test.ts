import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_PORTFOLIO_RISK_LIMITS } from "@memelab/contracts";
import { createHardeningService, SafetyPauseError } from "../../src/services/hardening-service";
import { createPortfolioRiskService } from "../../src/services/portfolio-risk-service";
import {
  ensureAccount,
  reconcileAccount,
  submitSimOrder,
} from "../../src/services/trading-service";

const NOW = 1_800_000_000_000;
const ACCOUNT = "g3-sim-account";

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM fill"),
    env.DB.prepare("DELETE FROM audit_log"),
    env.DB.prepare("DELETE FROM position"),
    env.DB.prepare("DELETE FROM ledger_entry"),
    env.DB.prepare("DELETE FROM sim_order"),
    env.DB.prepare("DELETE FROM sim_account"),
    env.DB.prepare("DELETE FROM risk_daily_stat"),
    env.DB.prepare("DELETE FROM portfolio_risk_config"),
    env.DB.prepare("DELETE FROM portfolio_correlation_group"),
    env.DB.prepare("DELETE FROM kill_switch_state"),
    env.DB.prepare("DELETE FROM incident_log"),
    env.DB.prepare("DELETE FROM circuit_breaker_state"),
    env.DB.prepare("DELETE FROM task_lease"),
  ]);
  await env.DB.prepare(
    `INSERT INTO kill_switch_state (id, active, reason, updated_at) VALUES ('global', 0, NULL, ?)`,
  )
    .bind(NOW)
    .run();
  await ensureAccount(env.DB, ACCOUNT, 10_000, NOW);
}

const order = (clientOrderId: string, amount: number, price = 100) => ({
  accountId: ACCOUNT,
  clientOrderId,
  tokenId: "cex:BTC/USDT",
  scope: "cex" as const,
  side: "BUY" as const,
  price,
  amount,
  strategyVersion: "g3-test",
  orderBook: Array.from({ length: Math.ceil(amount) }, () => [price, 1] as [number, number]),
});

describe("G3 portfolio risk & kill switch (real D1)", () => {
  beforeEach(reset);

  it("enforces versioned limits with mandatory evidence and zero overshoot on fault injection", async () => {
    const service = createPortfolioRiskService({ db: env.DB, now: () => NOW });
    await service.updateLimits(
      { ...DEFAULT_PORTFOLIO_RISK_LIMITS, maxOrderNotionalPct: 0.1 },
      "G3 fault-injection test: max order 10% equity",
      "tester",
    );
    const config = await service.getConfig();
    expect(config.version).toBe(2);
    expect(config.evidence).toContain("fault-injection");

    // 单笔 2000 > 10% * 10000 = 1000 -> 拒绝，账户与账本零变化。
    const oversized = await submitSimOrder(order("g3-big", 20), { db: env.DB, now: () => NOW });
    expect(oversized.order).toBeNull();
    expect(oversized.reason).toBe("MAX_ORDER_NOTIONAL");

    // 合规单 800 <= 1000 -> 成交并写入当日统计与账本，对账零差异。
    const ok = await submitSimOrder(order("g3-ok", 8), { db: env.DB, now: () => NOW });
    expect(ok.order?.status).toBe("FILLED");
    const status = await service.getStatus();
    expect(status.reconciliation.consistent).toBe(true);
    expect(status.dailyStats[0]?.notional).toBeCloseTo(800, 5);
    expect(status.exposure.totalExposure).toBeCloseTo(800, 5);
    expect(status.simOnly).toBe(true);
  });

  it("kill switch freezes all new orders and cron categories, then resumes cleanly", async () => {
    const service = createPortfolioRiskService({ db: env.DB, now: () => NOW });
    await service.activateKillSwitch("MANUAL_HALT", "owner");
    expect((await service.killSwitch()).active).toBe(true);

    const blocked = await submitSimOrder(order("g3-frozen", 1), { db: env.DB, now: () => NOW });
    expect(blocked.reason).toBe("KILL_SWITCH_ACTIVE");
    expect(blocked.order).toBeNull();

    const hardening = createHardeningService({ db: env.DB, now: () => NOW });
    expect((await hardening.getSafetyPause()).reason).toBe("KILL_SWITCH:MANUAL_HALT");
    await expect(hardening.assertTaskAllowed("TRADING")).rejects.toBeInstanceOf(SafetyPauseError);
    // Egress 回推恢复不会误解除 Kill Switch 对交易类任务的冻结。
    await hardening.recordEgressRecovery("market-collection");
    expect((await service.killSwitch()).active).toBe(true);
    await expect(hardening.assertTaskAllowed("TRADING")).rejects.toMatchObject({
      message: expect.stringContaining("KILL_SWITCH"),
    });

    await service.releaseKillSwitch("owner");
    expect((await service.killSwitch()).active).toBe(false);
    expect((await hardening.getSafetyPause()).active).toBe(false);
    const allowed = await submitSimOrder(order("g3-resumed", 1), { db: env.DB, now: () => NOW });
    expect(allowed.order?.status).toBe("FILLED");
    expect(await reconcileAccount(env.DB, ACCOUNT)).toMatchObject({ consistent: true });
  });

  it("enforces explicit correlation group limits only when configured with evidence", async () => {
    const service = createPortfolioRiskService({ db: env.DB, now: () => NOW });
    await service.updateLimits(
      { ...DEFAULT_PORTFOLIO_RISK_LIMITS, maxCorrelatedGroupPct: 0.1 },
      "G3 correlation test: group cap 10% equity",
      "tester",
    );
    // 无显式分组时相关性约束不生效。
    expect(
      (await submitSimOrder(order("g3-group-free", 20), { db: env.DB, now: () => NOW })).reason,
    ).not.toBe("MAX_CORRELATED_GROUP");
    await submitSimOrder(order("g3-group-seed", 5), { db: env.DB, now: () => NOW });

    const groups = await service.updateCorrelationGroups(
      [
        { tokenId: "cex:BTC/USDT", groupId: "L1_MAJORS" },
        { tokenId: "cex:ETH/USDT", groupId: "L1_MAJORS" },
      ],
      "G3 evidence: BTC and ETH share L1 majors factor",
      "owner",
    );
    expect(groups).toHaveLength(2);
    // 已有同组敞口 1000 (=10%)，再买同组标的触发 MAX_CORRELATED_GROUP。
    const blocked = await submitSimOrder(
      { ...order("g3-group-block", 1), tokenId: "cex:ETH/USDT" },
      { db: env.DB, now: () => NOW },
    );
    expect(blocked.reason).toBe("MAX_CORRELATED_GROUP");
    expect(blocked.order).toBeNull();
  });

  it("closes new BUY when every monitored source is down and reopens after recovery", async () => {
    await env.DB.batch([
      env.DB.prepare("UPDATE source_status SET status = 'down'"),
      env.DB.prepare("DELETE FROM source_status WHERE source_id = 'safetrade'"),
    ]);
    await env.DB.prepare(
      "INSERT INTO source_status (source_id, display_name, status, asset_class, updated_at) VALUES ('safetrade', 'SafeTrade', 'down', 'crypto_spot', ?)",
    )
      .bind(NOW)
      .run();

    const blocked = await submitSimOrder(order("g3-chain-down", 1), { db: env.DB, now: () => NOW });
    expect(blocked.reason).toBe("DATA_CHAIN_UNAVAILABLE");
    expect(blocked.order).toBeNull();

    await env.DB.prepare(
      "UPDATE source_status SET status = 'healthy' WHERE source_id = 'safetrade'",
    ).run();
    const allowed = await submitSimOrder(order("g3-chain-up", 1), { db: env.DB, now: () => NOW });
    expect(allowed.order?.status).toBe("FILLED");
    expect(allowed.reason).toBeUndefined();
  });

  it("exposes Access-protected management endpoints for status and kill switch command", async () => {
    const statusRes = await SELF.fetch("http://local.test/api/v1/portfolio/risk");
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      ok: boolean;
      data: { status: string; simOnly: boolean };
    };
    expect(statusBody.ok).toBe(true);
    expect(statusBody.data).toMatchObject({ status: "ok", simOnly: true });

    const activateRes = await SELF.fetch("http://local.test/api/v1/portfolio/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ACTIVATE", reason: "INCIDENT_TEST", actor: "owner" }),
    });
    expect(activateRes.status).toBe(200);
    expect(((await activateRes.json()) as { data: { active: boolean } }).data.active).toBe(true);

    const haltedRes = await SELF.fetch("http://local.test/api/v1/portfolio/risk");
    expect(((await haltedRes.json()) as { data: { status: string } }).data.status).toBe("halted");

    const releaseRes = await SELF.fetch("http://local.test/api/v1/portfolio/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "RELEASE", actor: "owner" }),
    });
    expect(releaseRes.status).toBe(200);
    expect(((await releaseRes.json()) as { data: { active: boolean } }).data.active).toBe(false);

    const badRes = await SELF.fetch("http://local.test/api/v1/portfolio/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ACTIVATE", actor: "" }),
    });
    expect(badRes.status).toBe(400);

    const groupsRes = await SELF.fetch("http://local.test/api/v1/portfolio/correlation-groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        groups: [{ tokenId: "cex:BTC/USDT", groupId: "L1_MAJORS" }],
        evidence: "Explicit BTC group tag for concentration control",
        actor: "owner",
      }),
    });
    expect(groupsRes.status).toBe(200);
    expect(
      ((await groupsRes.json()) as { data: Array<{ groupId: string }> }).data[0]?.groupId,
    ).toBe("L1_MAJORS");
  });
});
