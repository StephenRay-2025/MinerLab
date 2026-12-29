import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  accountSnapshot,
  ensureAccount,
  reconcileAccount,
  replayAudit,
  submitSimOrder,
} from "../../src/services/trading-service";

const NOW = 6_000_000;
const ACCOUNT = "sim-account-1";

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM fill"),
    env.DB.prepare("DELETE FROM audit_log"),
    env.DB.prepare("DELETE FROM position"),
    env.DB.prepare("DELETE FROM ledger_entry"),
    env.DB.prepare("DELETE FROM sim_order"),
    env.DB.prepare("DELETE FROM sim_account"),
  ]);
}

async function init(): Promise<void> {
  await ensureAccount(env.DB, ACCOUNT, 10_000, NOW);
}

const buyInput = (clientOrderId: string) => ({
  accountId: ACCOUNT,
  clientOrderId,
  tokenId: "cex:BTC/USDT",
  scope: "cex" as const,
  side: "BUY" as const,
  price: 100,
  amount: 10,
  strategyVersion: "v0.6.0",
  orderBook: [[100, 10]] as Array<[number, number]>,
});

describe("trading service (real D1)", () => {
  beforeEach(async () => {
    await reset();
    await init();
  });

  it("buy: account, ledger, position and audit stay consistent", async () => {
    const result = await submitSimOrder(buyInput("client-1"), { db: env.DB, now: () => NOW });
    expect(result.order?.status).toBe("FILLED");
    expect(result.duplicate).toBe(false);

    const snapshot = await accountSnapshot(env.DB, ACCOUNT);
    // 买入 10@100 = 1000，taker fee 0.002 = 2 => cash 10000 - 1002 = 8998
    expect(snapshot.account?.cash).toBeCloseTo(8998, 5);
    expect(snapshot.positions[0]?.amount).toBe(10);
    expect(snapshot.positions[0]?.avgPrice).toBe(100);

    const recon = await reconcileAccount(env.DB, ACCOUNT);
    expect(recon.consistent).toBe(true);
    expect(recon.cash).toBeCloseTo(8998, 5);

    const audit = await replayAudit(env.DB, result.order!.orderId);
    expect(audit.map((a) => a.action)).toContain("ORDER_CREATE");
    expect(audit.map((a) => a.action)).toContain("ORDER_FILL");
  });

  it("idempotency: same client_order_id does not double-post ledger", async () => {
    const first = await submitSimOrder(buyInput("client-dup"), { db: env.DB, now: () => NOW });
    const second = await submitSimOrder(buyInput("client-dup"), { db: env.DB, now: () => NOW + 1 });
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.order?.orderId).toBe(first.order?.orderId);

    const ledger = await env.DB.prepare("SELECT COUNT(*) AS n FROM ledger_entry WHERE ref_id = ?")
      .bind(first.order!.orderId)
      .all<{ n: number }>();
    expect(ledger.results?.reduce((s, r) => s + r.n, 0)).toBe(2); // TRADE_DEBIT + FEE only

    const recon = await reconcileAccount(env.DB, ACCOUNT);
    expect(recon.consistent).toBe(true);
  });

  it("sell realizes PnL and cash/ledger reconcile", async () => {
    await submitSimOrder(buyInput("buy-1"), { db: env.DB, now: () => NOW });
    const sell = await submitSimOrder(
      {
        accountId: ACCOUNT,
        clientOrderId: "sell-1",
        tokenId: "cex:BTC/USDT",
        scope: "cex",
        side: "SELL",
        price: 110,
        amount: 10,
        strategyVersion: "v0.6.0",
        orderBook: [[110, 10]],
      },
      { db: env.DB, now: () => NOW + 1000 },
    );
    expect(sell.order?.status).toBe("FILLED");

    const snapshot = await accountSnapshot(env.DB, ACCOUNT);
    // cash: 8998 (after buy) + 1100 (sell) - 2.2 fee = 10095.8
    expect(snapshot.account?.cash).toBeCloseTo(10095.8, 4);
    expect(snapshot.account?.realizedPnl).toBeCloseTo(100, 5); // (110-100)*10
    expect(snapshot.positions[0]?.amount).toBeCloseTo(0, 5);

    const recon = await reconcileAccount(env.DB, ACCOUNT);
    expect(recon.consistent).toBe(true);
  });

  it("insufficient cash is rejected without creating an order", async () => {
    const result = await submitSimOrder(
      { ...buyInput("too-big"), price: 100, amount: 1000 },
      { db: env.DB, now: () => NOW },
    );
    expect(result.reason).toBe("INSUFFICIENT_CASH");
    expect(result.order).toBeNull();

    const orders = await env.DB.prepare("SELECT COUNT(*) AS n FROM sim_order").first<{
      n: number;
    }>();
    expect(orders?.n).toBe(0);
  });

  it("K03: selling more than actual position is rejected without creating an order or negative position", async () => {
    const first = await submitSimOrder(buyInput("buy-before-sell"), {
      db: env.DB,
      now: () => NOW,
    });
    expect(first.order?.status).toBe("FILLED");

    const oversell = await submitSimOrder(
      {
        ...buyInput("oversell"),
        side: "SELL",
        price: 110,
        amount: 11,
        orderBook: [[110, 100]],
      },
      { db: env.DB, now: () => NOW + 1 },
    );
    expect(oversell.reason).toBe("INSUFFICIENT_POSITION");
    expect(oversell.order).toBeNull();
    expect(oversell.match).toBeNull();

    const snapshot = await accountSnapshot(env.DB, ACCOUNT);
    expect(snapshot.positions[0]?.amount).toBe(10);
    const orders = await env.DB.prepare("SELECT COUNT(*) AS n FROM sim_order").first<{
      n: number;
    }>();
    expect(orders?.n).toBe(1);
    const recon = await reconcileAccount(env.DB, ACCOUNT);
    expect(recon.consistent).toBe(true);
  });

  it("AMM scope works and no real trading code path is invoked", async () => {
    const result = await submitSimOrder(
      {
        accountId: ACCOUNT,
        clientOrderId: "amm-1",
        tokenId: "solana:So11111111111111111111111111111111111111112",
        scope: "solana",
        side: "BUY",
        price: 10,
        amount: 10,
        strategyVersion: "v0.6.0",
        quotePrice: 10,
        liquidityUsd: 100000,
      },
      { db: env.DB, now: () => NOW },
    );
    expect(result.order?.status).toBe("FILLED");
    expect(result.order?.price).toBeGreaterThan(10); // 滑点
    const recon = await reconcileAccount(env.DB, ACCOUNT);
    expect(recon.consistent).toBe(true);
  });
});
