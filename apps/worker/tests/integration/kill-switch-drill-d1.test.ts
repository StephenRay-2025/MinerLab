import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createPaperTradingService } from "../../src/services/paper-trading-service";
import { reconcileAccount } from "../../src/services/trading-service";

/** VER-7 / OP-4 一键停机演练：激活 -> 新单拒绝且账本不变 -> 审计 -> 解除 -> 恢复下单。 */
const NOW = 1_800_000_000_000;
const ACCOUNT = "g4-personal-sim";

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
    env.DB.prepare("DELETE FROM paper_trading_config"),
    env.DB.prepare("DELETE FROM paper_order_event"),
  ]);
  await env.DB.prepare(
    `INSERT INTO kill_switch_state (id, active, reason, updated_at) VALUES ('global', 0, NULL, ?)`,
  )
    .bind(NOW)
    .run();
}

const orderBody = (clientOrderId: string) =>
  JSON.stringify({
    clientOrderId,
    tokenId: "gateio:ETH/USDT",
    scope: "cex",
    side: "BUY",
    price: 2000,
    amount: 0.5,
    strategyVersion: "ring_score@1.0.0",
    orderBook: [[2001, 10]],
  });

beforeEach(reset);

describe("VER-7 one-click Kill Switch drill (real D1)", () => {
  it("freezes new orders with zero ledger drift and resumes cleanly", async () => {
    const svc = createPaperTradingService({ db: env.DB, now: () => NOW });
    await svc.ensureBaseline();

    const first = await svc.submitOrder(JSON.parse(orderBody("drill-before")));
    expect(first.order?.status).toBe("FILLED");
    const before = await reconcileAccount(env.DB, ACCOUNT);
    expect(before.consistent).toBe(true);

    const activate = await SELF.fetch("http://local.test/api/v1/portfolio/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ACTIVATE", reason: "ONE_CLICK_DRILL", actor: "owner" }),
    });
    expect(activate.status).toBe(200);
    expect(((await activate.json()) as { data: { active: boolean } }).data.active).toBe(true);

    const halted = await svc.submitOrder(JSON.parse(orderBody("drill-halted")));
    expect(halted.order).toBeNull();
    expect(halted.reason).toBe("KILL_SWITCH_ACTIVE");
    const during = await reconcileAccount(env.DB, ACCOUNT);
    expect(during.cash).toBe(before.cash);
    expect(during.ledgerSum).toBe(before.ledgerSum);
    expect(during.consistent).toBe(true);

    const risk = await SELF.fetch("http://local.test/api/v1/portfolio/risk");
    expect(((await risk.json()) as { data: { status: string } }).data.status).toBe("halted");

    const events = await env.DB.prepare(
      "SELECT kind, message FROM incident_log WHERE kind IN ('PAUSE','RESUME') ORDER BY created_at",
    ).all<{ kind: string; message: string }>();
    expect(
      events.results?.some((e) => e.kind === "PAUSE" && e.message.includes("KILL_SWITCH")),
    ).toBe(true);

    const release = await SELF.fetch("http://local.test/api/v1/portfolio/kill-switch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "RELEASE", actor: "owner" }),
    });
    expect(release.status).toBe(200);
    expect(((await release.json()) as { data: { active: boolean } }).data.active).toBe(false);

    const after = await svc.submitOrder(JSON.parse(orderBody("drill-after")));
    expect(after.order?.status).toBe("FILLED");
    const recon = await reconcileAccount(env.DB, ACCOUNT);
    expect(recon.consistent).toBe(true);
    expect(recon.ledgerSum).not.toBe(before.ledgerSum);

    const orderEvents = await env.DB.prepare(
      "SELECT status, reason FROM paper_order_event WHERE client_order_id = 'drill-halted'",
    ).first<{ status: string; reason: string | null }>();
    expect(orderEvents).toMatchObject({ status: "REJECTED", reason: "KILL_SWITCH_ACTIVE" });
  });
});
