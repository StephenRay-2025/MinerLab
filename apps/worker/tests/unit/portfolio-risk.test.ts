import type { PortfolioRiskLimits } from "@memelab/contracts";
import { describe, expect, it } from "vitest";
import {
  dayKeyOf,
  evaluatePortfolioRisk,
  type PortfolioRiskInput,
} from "../../src/risk/portfolio-risk";

const LIMITS: PortfolioRiskLimits = {
  maxOrderNotionalPct: 0.2,
  maxDailyNotionalPct: 0.5,
  maxTotalExposurePct: 0.6,
  maxSingleTokenPct: 0.3,
  maxCorrelatedGroupPct: 0.4,
  maxPositions: 2,
  maxDailyLossPct: 0.05,
  takeProfitPct: 0.1,
};

const BASE: PortfolioRiskInput = {
  side: "BUY",
  tokenId: "cex:BTC/USDT",
  price: 100,
  amount: 10, // notional 1000 = 10% of 10,000
  equity: 10_000,
  currentExposure: 0,
  tokenExposure: 0,
  groupExposure: 0,
  positionCount: 0,
  dailyNotional: 0,
  dailyRealizedPnl: 0,
  dataChainHealthy: true,
  killSwitchActive: false,
  limits: LIMITS,
};

describe("G3 portfolio risk pure engine (ADR-0013)", () => {
  it("allows a compliant order and reports deterministic metrics", () => {
    const d = evaluatePortfolioRisk(BASE);
    expect(d.allowed).toBe(true);
    expect(d.reasons).toEqual([]);
    expect(d.metrics.orderNotional).toBe(1000);
    expect(d.metrics.exposureAfter).toBe(1000);
    expect(d.metrics.positionCountAfter).toBe(1);
  });

  it("kill switch overrides all other checks", () => {
    const d = evaluatePortfolioRisk({
      ...BASE,
      killSwitchActive: true,
      price: 100,
      amount: 100_000,
      equity: 0,
    });
    expect(d.allowed).toBe(false);
    expect(d.reasons).toEqual(["KILL_SWITCH_ACTIVE"]);
  });

  it("rejects invalid equity and all six limit dimensions deterministically", () => {
    expect(evaluatePortfolioRisk({ ...BASE, equity: 0 }).reasons).toContain("INVALID_EQUITY");
    expect(evaluatePortfolioRisk({ ...BASE, amount: 25 }).reasons).toContain("MAX_ORDER_NOTIONAL");
    expect(evaluatePortfolioRisk({ ...BASE, dailyNotional: 4_500 }).reasons).toContain(
      "MAX_DAILY_NOTIONAL",
    );
    expect(evaluatePortfolioRisk({ ...BASE, currentExposure: 5_500 }).reasons).toContain(
      "MAX_TOTAL_EXPOSURE",
    );
    expect(evaluatePortfolioRisk({ ...BASE, tokenExposure: 2_500 }).reasons).toContain(
      "MAX_SINGLE_TOKEN",
    );
    expect(
      evaluatePortfolioRisk({
        ...BASE,
        correlationGroup: "L1_MAJORS",
        groupExposure: 3_500,
      }).reasons,
    ).toContain("MAX_CORRELATED_GROUP");
    expect(evaluatePortfolioRisk({ ...BASE, positionCount: 2 }).reasons).toContain("MAX_POSITIONS");
  });

  it("blocks new BUY on daily stop-loss but still allows SELL to de-risk", () => {
    const stopped = { ...BASE, dailyRealizedPnl: -600 };
    expect(evaluatePortfolioRisk(stopped).reasons).toContain("DAILY_STOP_LOSS");
    const sell = evaluatePortfolioRisk({
      ...stopped,
      side: "SELL",
      tokenExposure: 1_000,
      currentExposure: 1_000,
      positionCount: 1,
    });
    expect(sell.allowed).toBe(true);
    expect(sell.metrics.exposureAfter).toBe(0);
  });

  it("emits take-profit alert without blocking", () => {
    const d = evaluatePortfolioRisk({ ...BASE, dailyRealizedPnl: 1_200 });
    expect(d.allowed).toBe(true);
    expect(d.alerts).toEqual(["PORTFOLIO_TAKE_PROFIT"]);
  });

  it("does not fabricate correlated group exposure when no group is declared", () => {
    const d = evaluatePortfolioRisk({ ...BASE, groupExposure: 99_999 });
    expect(d.allowed).toBe(true);
    expect(d.metrics.groupExposureAfter).toBeNull();
    expect(d.reasons).not.toContain("MAX_CORRELATED_GROUP");
  });

  it("closes new BUY when the data chain has no healthy source but keeps SELL open", () => {
    const broken = evaluatePortfolioRisk({ ...BASE, dataChainHealthy: false });
    expect(broken.allowed).toBe(false);
    expect(broken.reasons).toContain("DATA_CHAIN_UNAVAILABLE");
    const sell = evaluatePortfolioRisk({
      ...BASE,
      side: "SELL",
      dataChainHealthy: false,
      tokenExposure: 1_000,
      currentExposure: 1_000,
      positionCount: 1,
    });
    expect(sell.allowed).toBe(true);
  });

  it("derives UTC day keys", () => {
    expect(dayKeyOf(Date.UTC(2026, 11, 30, 15, 0))).toBe("2026-12-30");
    expect(dayKeyOf(Date.UTC(2026, 11, 30, 23, 59))).toBe("2026-12-30");
  });
});
