import { assertTransition, canTransition, DEFAULT_RISK_LIMITS } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import { matchAmm, matchCexOrderBook, checkRiskLimits } from "../../src/trading/matching";
import {
  assertSimulationOnly,
  guardCapability,
  RealTradingBlocked,
} from "../../src/trading/sim-guard";

describe("SIM_ONLY guard", () => {
  it("always blocks real trading intents", () => {
    expect(() => assertSimulationOnly("exchange order")).toThrow(RealTradingBlocked);
    expect(() => guardCapability("exchange_order_submit")).toThrow(RealTradingBlocked);
    expect(() => guardCapability("chain_transaction_sign")).toThrow(RealTradingBlocked);
    expect(() => guardCapability("wallet_private_key")).toThrow(RealTradingBlocked);
  });

  it("allows simulation capabilities", () => {
    expect(() => guardCapability("sim_order")).not.toThrow();
  });
});

describe("order state machine", () => {
  it("allows legal transitions", () => {
    expect(canTransition("PENDING_CREATE", "OPEN")).toBe(true);
    expect(canTransition("OPEN", "PARTIALLY_FILLED")).toBe(true);
    expect(canTransition("PARTIALLY_FILLED", "FILLED")).toBe(true);
    expect(canTransition("OPEN", "PENDING_CANCEL")).toBe(true);
    expect(canTransition("PENDING_CANCEL", "CANCELED")).toBe(true);
  });

  it("rejects illegal transitions", () => {
    expect(canTransition("FILLED", "OPEN")).toBe(false);
    expect(canTransition("CANCELED", "FILLED")).toBe(false);
    expect(() => assertTransition("FAILED", "FILLED")).toThrow(/Invalid order transition/);
  });
});

describe("CEX order book matching", () => {
  it("walks asks from low to high for BUY with partial fill", () => {
    const result = matchCexOrderBook(
      "BUY",
      10,
      [
        [100, 3],
        [101, 4],
        [102, 5],
      ],
      DEFAULT_RISK_LIMITS,
    );
    expect(result.status).toBe("FILLED");
    expect(result.filledAmount).toBe(10);
    expect(result.fills.map((f) => f.price)).toEqual([100, 101, 102]);
    expect(result.fills[2].amount).toBe(3);
    expect(result.totalFee).toBeGreaterThan(0);
  });

  it("walks bids from high to low for SELL and respects liquidity", () => {
    const result = matchCexOrderBook(
      "SELL",
      10,
      [
        [99, 2],
        [98, 3],
      ],
      DEFAULT_RISK_LIMITS,
    );
    expect(result.status).toBe("PARTIALLY_FILLED");
    expect(result.filledAmount).toBe(5);
    expect(result.fills[0].price).toBe(99);
  });

  it("returns FAILED with no liquidity", () => {
    const result = matchCexOrderBook("BUY", 10, [], DEFAULT_RISK_LIMITS);
    expect(result.status).toBe("FAILED");
    expect(result.filledAmount).toBe(0);
  });
});

describe("AMM matching", () => {
  it("applies price impact as slippage and caps at 10% liquidity", () => {
    const result = matchAmm("BUY", 10, 100, 100000, DEFAULT_RISK_LIMITS);
    expect(result.fills[0].price).toBeGreaterThan(100); // BUY 滑点向上
    expect(result.avgPrice).toBeGreaterThan(100);
    expect(result.status).toBe("FILLED");
  });

  it("partially fills when order exceeds 10% of pool liquidity", () => {
    const result = matchAmm("BUY", 100, 100, 10000, DEFAULT_RISK_LIMITS); // notional 10000 > 1000 cap
    expect(result.status).toBe("PARTIALLY_FILLED");
    expect(result.filledAmount).toBeCloseTo(10, 5);
  });

  it("fails with missing/invalid liquidity", () => {
    expect(matchAmm("BUY", 10, 100, null, DEFAULT_RISK_LIMITS).status).toBe("FAILED");
    expect(matchAmm("BUY", 10, 0, 100000, DEFAULT_RISK_LIMITS).status).toBe("FAILED");
  });

  it("SELL slippage moves price down", () => {
    const result = matchAmm("SELL", 10, 100, 100000, DEFAULT_RISK_LIMITS);
    expect(result.avgPrice).toBeLessThan(100);
  });
});

describe("risk limits", () => {
  it("rejects on stop loss / take profit", () => {
    const base = {
      side: "BUY" as const,
      entryPrice: 100,
      currentPrice: 100,
      positionValue: 1000,
      accountEquity: 10000,
      orderAgeMs: 0,
      limits: DEFAULT_RISK_LIMITS,
    };
    expect(checkRiskLimits({ ...base, currentPrice: 94 }).action).toBe("REJECT");
    expect(checkRiskLimits({ ...base, currentPrice: 111 })).toMatchObject({
      reason: "TAKE_PROFIT",
    });
  });

  it("rejects on timeout and position limit", () => {
    const base = {
      side: "BUY" as const,
      entryPrice: 100,
      currentPrice: 100,
      positionValue: 1000,
      accountEquity: 10000,
      orderAgeMs: 0,
      limits: DEFAULT_RISK_LIMITS,
    };
    expect(checkRiskLimits({ ...base, orderAgeMs: 999999 })).toMatchObject({ reason: "TIMEOUT" });
    expect(checkRiskLimits({ ...base, positionValue: 3000 })).toMatchObject({
      reason: "POSITION_LIMIT",
    });
  });
});
