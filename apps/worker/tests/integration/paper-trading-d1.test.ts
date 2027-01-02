import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Ticker } from "@memelab/contracts";
import { insertTicker } from "../../src/repositories/market-data";
import { listPaperOrderEvents } from "../../src/repositories/paper-trading";
import { createPortfolioRiskService } from "../../src/services/portfolio-risk-service";
import { createPaperTradingService } from "../../src/services/paper-trading-service";
import { runLiveStrategies } from "../../src/services/live-strategy-service";
import { reconcileAccount } from "../../src/services/trading-service";

const NOW = 1_800_000_000_000;
const ACCOUNT = "g4-personal-sim";

const service = () => createPaperTradingService({ db: env.DB, now: () => NOW });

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
    env.DB.prepare("DELETE FROM signal_outcome"),
    env.DB.prepare("DELETE FROM reject_reason"),
    env.DB.prepare("DELETE FROM signal"),
    env.DB.prepare("DELETE FROM score_evaluation"),
    env.DB.prepare("DELETE FROM feature_snapshot"),
    env.DB.prepare("DELETE FROM market_ticker"),
    env.DB.prepare("DELETE FROM source_status"),
  ]);
  await env.DB.prepare(
    `INSERT INTO kill_switch_state (id, active, reason, updated_at) VALUES ('global', 0, NULL, ?)`,
  )
    .bind(NOW)
    .run();
  await env.DB.prepare(
    `INSERT INTO source_status (source_id, display_name, status, last_checked_at, last_success_at, last_error_code, updated_at, asset_class)
     VALUES ('gateio', 'Gate.io', 'healthy', ?, ?, NULL, ?, 'crypto_spot')`,
  )
    .bind(NOW, NOW, NOW)
    .run();
}

async function seedTickerHistory(count = 30): Promise<void> {
  for (let i = 0; i < count; i++) {
    const ts = NOW - (count - i) * 60_000;
    const last = 2000 + Math.sin(i / 3) * 40 + i * 0.5;
    const ticker: Ticker = {
      symbol: "ETH/USDT",
      source: "gateio",
      timestamp: ts,
      open: null,
      high: null,
      low: null,
      close: null,
      last,
      volume: 100,
      quoteVolume: 200_000,
      bid: last - 1,
      ask: last + 1,
      quality: "fresh",
      raw: null,
      assetClass: "crypto_spot",
    };
    await insertTicker(env.DB, ticker, ts);
  }
}

beforeEach(reset);

describe("paper trading production chain (ENG-1/2/3/4/5)", () => {
  it("initializes baseline idempotently, fills an order atomically and records events", async () => {
    const first = await service().ensureBaseline();
    const second = await service().ensureBaseline();
    expect(first.version).toBe(1);
    expect(second.version).toBe(1);
    expect(first.initialCash).toBe(10_000);

    const result = await service().submitOrder({
      clientOrderId: "manual-1",
      tokenId: "gateio:ETH/USDT",
      scope: "cex",
      side: "BUY",
      price: 2000,
      amount: 0.5,
      strategyVersion: "ring_score@1.0.0",
      orderBook: [[2001, 10]],
    });
    expect(result.duplicate).toBe(false);
    expect(result.reason).toBeNull();
    expect(result.order?.status).toBe("FILLED");
    expect(result.order?.price).toBe(2001);
    expect(result.match?.fillCount).toBe(1);

    const recon = await reconcileAccount(env.DB, ACCOUNT);
    expect(recon.consistent).toBe(true);
    expect(recon.discrepancy).toBeCloseTo(0);

    const duplicate = await service().submitOrder({
      clientOrderId: "manual-1",
      tokenId: "gateio:ETH/USDT",
      scope: "cex",
      side: "BUY",
      price: 2000,
      amount: 0.5,
      strategyVersion: "ring_score@1.0.0",
      orderBook: [[2001, 10]],
    });
    expect(duplicate.duplicate).toBe(true);

    const replayRes = await SELF.fetch(
      `http://local.test/api/v1/paper-trading/replay/${result.order!.orderId}`,
    );
    expect(replayRes.status).toBe(200);
    const actions = ((await replayRes.json()) as { data: Array<{ action: string }> }).data.map(
      (e) => e.action,
    );
    expect(actions).toContain("ORDER_CREATE");
    expect(actions).toContain("ORDER_FILL");

    const events = await listPaperOrderEvents(env.DB, 10);
    expect(events.map((e) => e.status)).toEqual(["DUPLICATE", "FILLED"]);
  });

  it("records KILL_SWITCH_ACTIVE rejection without touching the ledger", async () => {
    await service().ensureBaseline();
    await createPortfolioRiskService({ db: env.DB, now: () => NOW }).applyKillSwitch({
      action: "ACTIVATE",
      reason: "INCIDENT_TEST",
      actor: "owner",
    });
    const result = await service().submitOrder({
      clientOrderId: "halted-1",
      tokenId: "gateio:ETH/USDT",
      scope: "cex",
      side: "BUY",
      price: 2000,
      amount: 0.5,
      strategyVersion: "live-test",
      orderBook: [[2001, 10]],
    });
    expect(result.order).toBeNull();
    expect(result.reason).toBe("KILL_SWITCH_ACTIVE");
    const events = await listPaperOrderEvents(env.DB, 5);
    expect(events[0]).toMatchObject({ status: "REJECTED", reason: "KILL_SWITCH_ACTIVE" });
    expect((await reconcileAccount(env.DB, ACCOUNT)).ledgerSum).toBe(10_000);
  });

  it("runs 3 live strategies on real ticker history and executes a cycle", async () => {
    await seedTickerHistory(30);
    await service().ensureBaseline();
    const first = await runLiveStrategies(env.DB, NOW);
    expect(first.evaluated).toBe(1);
    expect(first.decisions).toHaveLength(3);
    expect(first.decisions.map((d) => d.strategyId).sort()).toEqual([
      "mean_reversion",
      "momentum_breakout",
      "ring_score",
    ]);

    const cycleRes = await SELF.fetch("http://local.test/api/v1/paper-trading/run", {
      method: "POST",
    });
    expect(cycleRes.status).toBe(200);
    const cycle = (
      (await cycleRes.json()) as {
        data: { checkedAt: number; signalsEvaluated: number };
      }
    ).data;
    expect(cycle.checkedAt).toBeGreaterThan(0);
    expect(cycle.signalsEvaluated).toBeGreaterThanOrEqual(1);
    expect((await reconcileAccount(env.DB, ACCOUNT)).consistent).toBe(true);
    const events = await listPaperOrderEvents(env.DB, 20);
    expect(events.length).toBeGreaterThanOrEqual(1);

    const status = await service().getStatus();
    expect(status.baseline.version).toBe(1);
    expect(status.reconciliation.consistent).toBe(true);
    expect(status.liveStrategies.length).toBeGreaterThan(0);
  });

  it("exposes Access-protected management endpoints with Zod validation", async () => {
    const statusRes = await SELF.fetch("http://local.test/api/v1/paper-trading/status");
    expect(statusRes.status).toBe(200);
    expect(
      ((await statusRes.json()) as { data: { baseline: { version: number } } }).data.baseline
        .version,
    ).toBe(1);

    const badOrder = await SELF.fetch("http://local.test/api/v1/paper-trading/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ price: -1 }),
    });
    expect(badOrder.status).toBe(400);

    const badBaseline = await SELF.fetch("http://local.test/api/v1/paper-trading/baseline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId: ACCOUNT,
        initialCash: 20_000,
        feeMaker: 0.001,
        feeTaker: 0.001,
        feeFlat: 0,
        slippageBps: 10,
        evidence: "x",
        actor: "owner",
      }),
    });
    expect(badBaseline.status).toBe(400);

    const okBaseline = await SELF.fetch("http://local.test/api/v1/paper-trading/baseline", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId: ACCOUNT,
        initialCash: 20_000,
        feeMaker: 0.001,
        feeTaker: 0.001,
        feeFlat: 0,
        slippageBps: 10,
        evidence: "Updated personal paper baseline with backtest evidence",
        actor: "owner",
      }),
    });
    expect(okBaseline.status).toBe(200);
    expect(
      ((await okBaseline.json()) as { data: { version: number; initialCash: number } }).data,
    ).toMatchObject({ version: 2, initialCash: 20_000 });
  });
});
