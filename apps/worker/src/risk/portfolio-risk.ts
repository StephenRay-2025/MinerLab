import {
  DEFAULT_PORTFOLIO_RISK_LIMITS,
  type PortfolioRiskDecision,
  type PortfolioRiskLimits,
  type PortfolioRiskReason,
} from "@memelab/contracts";

/** 纯函数风控引擎的数值容差，避免浮点比较在边界上抖动。 */
const EPS = 1e-9;

export interface PortfolioRiskInput {
  side: "BUY" | "SELL";
  tokenId: string;
  price: number;
  amount: number;
  /** 账户权益（cash + lockedCash + 持仓市值），作为所有比例口径分母。 */
  equity: number;
  /** 组合当前总敞口（各持仓 amount * avg_price 之和）。 */
  currentExposure: number;
  /** 当前标的敞口（仅该 tokenId）。 */
  tokenExposure: number;
  /** 当前相关性组敞口；未提供 correlationGroup 时传 0 且结果返回 null。 */
  groupExposure: number;
  correlationGroup?: string | null;
  /** 当前非零持仓标的数（不含本单拟新增的标的）。 */
  positionCount: number;
  /** 当日已累计成交名义金额（含本单之前）。 */
  dailyNotional: number;
  /** 当日已实现盈亏（负数为亏损）。 */
  dailyRealizedPnl: number;
  /** 数据链健康闸：false 表示当前没有任何 healthy 行情源（G3×G4 闭环）。 */
  dataChainHealthy: boolean;
  killSwitchActive: boolean;
  limits?: PortfolioRiskLimits;
}

/**
 * 组合级交易前风控判定（纯函数、确定性、无外部 I/O）。
 *
 * - Kill Switch 优先于一切限额：激活后任何新单一律拒绝。
 * - 日止损仅阻断新增买入，允许 SELL 减仓（故障安全：保留退出通道）。
 * - 相关性集中度仅在调用方显式提供 correlationGroup 时生效，不臆造相关性。
 * - 止盈只产生告警，不阻断交易。
 */
export function evaluatePortfolioRisk(input: PortfolioRiskInput): PortfolioRiskDecision {
  const limits = input.limits ?? DEFAULT_PORTFOLIO_RISK_LIMITS;
  const reasons: PortfolioRiskReason[] = [];
  const alerts: PortfolioRiskDecision["alerts"] = [];
  const orderNotional =
    Number.isFinite(input.price) && Number.isFinite(input.amount)
      ? Math.max(0, input.price * input.amount)
      : Number.NaN;
  const equity = input.equity;

  const baseMetrics = {
    equity,
    orderNotional,
    exposureAfter: input.currentExposure,
    tokenExposureAfter: input.tokenExposure,
    groupExposureAfter: input.correlationGroup ? input.groupExposure : null,
    positionCountAfter: input.positionCount,
    dailyNotionalAfter: input.dailyNotional,
    dailyRealizedPnl: input.dailyRealizedPnl,
    dataChainHealthy: input.dataChainHealthy,
  };

  if (input.killSwitchActive) {
    reasons.push("KILL_SWITCH_ACTIVE");
    return { allowed: false, reasons, alerts, metrics: baseMetrics };
  }
  if (!Number.isFinite(equity) || equity <= 0 || !Number.isFinite(orderNotional)) {
    reasons.push("INVALID_EQUITY");
    return { allowed: false, reasons, alerts, metrics: baseMetrics };
  }

  // 卖出仅能降低或维持敞口，不把卖出名义计入新增敞口上限。
  const signedDelta =
    input.side === "BUY" ? orderNotional : -Math.min(orderNotional, input.tokenExposure);
  const exposureAfter = Math.max(0, input.currentExposure + signedDelta);
  const tokenExposureAfter = Math.max(0, input.tokenExposure + signedDelta);
  const groupExposureAfter = input.correlationGroup
    ? Math.max(0, input.groupExposure + signedDelta)
    : null;
  const positionCountAfter =
    input.side === "BUY" && input.tokenExposure <= EPS
      ? input.positionCount + 1
      : input.positionCount;
  const dailyNotionalAfter = input.dailyNotional + orderNotional;

  const metrics = {
    equity,
    orderNotional,
    exposureAfter,
    tokenExposureAfter,
    groupExposureAfter,
    positionCountAfter,
    dailyNotionalAfter,
    dailyRealizedPnl: input.dailyRealizedPnl,
    dataChainHealthy: input.dataChainHealthy,
  };

  if (limits.maxOrderNotionalPct > 0 && orderNotional > limits.maxOrderNotionalPct * equity + EPS) {
    reasons.push("MAX_ORDER_NOTIONAL");
  }
  if (
    limits.maxDailyNotionalPct > 0 &&
    dailyNotionalAfter > limits.maxDailyNotionalPct * equity + EPS
  ) {
    reasons.push("MAX_DAILY_NOTIONAL");
  }
  if (limits.maxTotalExposurePct > 0 && exposureAfter > limits.maxTotalExposurePct * equity + EPS) {
    reasons.push("MAX_TOTAL_EXPOSURE");
  }
  if (
    limits.maxSingleTokenPct > 0 &&
    tokenExposureAfter > limits.maxSingleTokenPct * equity + EPS
  ) {
    reasons.push("MAX_SINGLE_TOKEN");
  }
  if (
    groupExposureAfter !== null &&
    limits.maxCorrelatedGroupPct > 0 &&
    groupExposureAfter > limits.maxCorrelatedGroupPct * equity + EPS
  ) {
    reasons.push("MAX_CORRELATED_GROUP");
  }
  if (positionCountAfter > limits.maxPositions) {
    reasons.push("MAX_POSITIONS");
  }
  if (
    input.side === "BUY" &&
    limits.maxDailyLossPct > 0 &&
    input.dailyRealizedPnl <= -limits.maxDailyLossPct * equity + EPS
  ) {
    reasons.push("DAILY_STOP_LOSS");
  }
  // 数据链质量闸（G3×G4 闭环）：无任何 healthy 行情源时禁止新增买入，
  // 保留 SELL 减仓通道；数据链恢复后自动放行。
  if (input.side === "BUY" && !input.dataChainHealthy) {
    reasons.push("DATA_CHAIN_UNAVAILABLE");
  }
  if (limits.takeProfitPct > 0 && input.dailyRealizedPnl >= limits.takeProfitPct * equity - EPS) {
    alerts.push("PORTFOLIO_TAKE_PROFIT");
  }

  return { allowed: reasons.length === 0, reasons, alerts, metrics };
}

/** 由 UTC 毫秒时间戳推导日统计键（YYYY-MM-DD）。 */
export function dayKeyOf(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}
