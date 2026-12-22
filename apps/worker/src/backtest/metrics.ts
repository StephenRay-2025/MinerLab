import {
  type BacktestMetrics,
  type BacktestTrade,
  type EquityPoint,
  type OHLCV,
} from "@memelab/contracts";
import { parseIntervalMs } from "./coverage";

/**
 * 指标与 1/N 等权基线（B005）：全部纯函数，口径固化并在报告中披露。
 * 明确不实现 Alpha/Beta 归因。
 */

export const METRIC_DEFINITIONS: Record<string, string> = {
  totalReturnPct: "(finalEquity / initialCash - 1) * 100，百分点。",
  winRate: "盈利平仓笔数 / 已平仓回合数（FIFO 配对，含手续费）；无平仓回合为 0。",
  profitFactor:
    "Σ盈利回合净额 / |Σ亏损回合净额|；无亏损且有盈利时为 null（数学上 +∞，不以有限大数伪造），无回合时为 0。",
  maxDrawdownPct: "资金曲线 max((peak - equity) / peak * 100)，峰值到谷值最大跌幅，百分点。",
  avgHoldingMs: "已平仓回合的 (平仓时间 - 开仓时间) 均值（毫秒），按平仓数量加权；无回合为 0。",
  tradeCount: "FILLED 与 PARTIALLY_FILLED 成交笔数（FAILED 不计入）。",
  finalEquity: "末根 K 线估值 = 现金 + 持仓数量 × 末根收盘价。",
  sharpe:
    "按每根 K 线资金收益率的 (均值 / 样本标准差) × sqrt(periodsPerYear) 年化，无风险利率 0；样本 < 2 或标准差为 0 时为 0。",
  sortino:
    "按每根 K 线资金收益率的 (均值 / 下行标准差) × sqrt(periodsPerYear) 年化，目标收益率 0；下行偏差为 0 且均值 > 0 时为 null，否则为 0。",
  calmar:
    "年化收益率(%) / 最大回撤(%)，年化收益率 = ((finalEquity/initialCash)^(periodsPerYear/periods) - 1) * 100；最大回撤为 0 且年化 > 0 时为 null。",
  baselineReturnPct:
    "1/N 等权买入持有基线：各标的首根 open 买入、末根 close 估值、无费用，取算术平均。",
};

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/** 每年 K 线根数（按 365 天折算）。 */
export function computePeriodsPerYear(interval: string | number): number {
  const ms = typeof interval === "number" ? interval : parseIntervalMs(interval);
  return YEAR_MS / ms;
}

/**
 * 1/N 等权买入持有基线：对相同标的集合等权买入持有。
 * 每个标的返回 (末根 close / 首根 open - 1) * 100，组合取算术平均，完全可复现。
 */
export function computeBaselineReturnPct(sets: readonly (readonly OHLCV[])[]): number {
  const returns: number[] = [];
  for (const candles of sets) {
    if (candles.length === 0) continue;
    const ordered = [...candles].sort((a, b) => a[0] - b[0]);
    const firstOpen = ordered[0][1];
    const lastClose = ordered[ordered.length - 1][4];
    if (firstOpen > 0 && Number.isFinite(lastClose)) {
      returns.push((lastClose / firstOpen - 1) * 100);
    }
  }
  return returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
}

interface BuyLot {
  price: number;
  amount: number;
  fee: number;
  ts: number;
}

export interface MetricsInput {
  initialCash: number;
  equityCurve: readonly EquityPoint[];
  trades: readonly BacktestTrade[];
  baselineReturnPct: number;
  periodsPerYear: number;
}

/** FIFO 配对成交，计算已实现盈亏与持仓时长。 */
function roundTrips(trades: readonly BacktestTrade[]): { pnls: number[]; holdingMs: number[] } {
  const lots: BuyLot[] = [];
  const pnls: number[] = [];
  const holdingMs: number[] = [];

  for (const trade of trades) {
    if (trade.status === "FAILED" || trade.amount <= 0) continue;
    if (trade.side === "BUY") {
      lots.push({ price: trade.price, amount: trade.amount, fee: trade.fee, ts: trade.ts });
      continue;
    }
    let remaining = trade.amount;
    let held = 0;
    while (remaining > 1e-12 && lots.length > 0) {
      const lot = lots[0];
      const take = Math.min(remaining, lot.amount);
      const feeShare = lot.amount > 0 ? lot.fee * (take / lot.amount) : 0;
      const pnl =
        take * trade.price - trade.fee * (take / trade.amount) - (take * lot.price + feeShare);
      pnls.push(pnl);
      held += (trade.ts - lot.ts) * take;
      remaining -= take;
      lot.amount -= take;
      lot.fee -= feeShare;
      if (lot.amount <= 1e-12) lots.shift();
    }
    const matched = trade.amount - remaining;
    if (matched > 0) holdingMs.push(held / matched);
  }
  return { pnls, holdingMs };
}

export function computeBacktestMetrics(input: MetricsInput): BacktestMetrics {
  const { initialCash, equityCurve, trades, baselineReturnPct, periodsPerYear } = input;
  const finalEquity =
    equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].equity : initialCash;
  const totalReturnPct = initialCash > 0 ? (finalEquity / initialCash - 1) * 100 : 0;

  let peak = 0;
  let maxDrawdownPct = 0;
  for (const point of equityCurve) {
    peak = Math.max(peak, point.equity);
    if (peak > 0) {
      maxDrawdownPct = Math.max(maxDrawdownPct, ((peak - point.equity) / peak) * 100);
    }
  }

  const returns: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) returns.push(equityCurve[i].equity / prev - 1);
  }
  const mean = returns.length > 0 ? returns.reduce((a, b) => a + b, 0) / returns.length : 0;
  const variance =
    returns.length > 1
      ? returns.reduce((sum, r) => sum + (r - mean) ** 2, 0) / (returns.length - 1)
      : 0;
  const stdev = Math.sqrt(variance);
  const annualFactor = Math.sqrt(Math.max(0, periodsPerYear));
  const sharpe = returns.length < 2 || stdev === 0 ? 0 : (mean / stdev) * annualFactor;

  const downside =
    returns.length > 0
      ? Math.sqrt(returns.reduce((sum, r) => sum + Math.min(r, 0) ** 2, 0) / returns.length)
      : 0;
  const sortino =
    returns.length < 2 || downside === 0 ? (mean > 0 ? null : 0) : (mean / downside) * annualFactor;

  const periods = Math.max(0, equityCurve.length - 1);
  const annualizedReturnPct =
    periods > 0 && initialCash > 0
      ? finalEquity <= 0
        ? -100
        : ((finalEquity / initialCash) ** (periodsPerYear / periods) - 1) * 100
      : 0;
  const calmar =
    maxDrawdownPct === 0
      ? annualizedReturnPct > 0
        ? null
        : 0
      : annualizedReturnPct / maxDrawdownPct;

  const { pnls, holdingMs } = roundTrips(trades);
  const wins = pnls.filter((p) => p > 0).length;
  const losses = pnls.filter((p) => p < 0);
  const grossProfit = pnls.filter((p) => p > 0).reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  const profitFactor = grossLoss === 0 ? (grossProfit > 0 ? null : 0) : grossProfit / grossLoss;
  const tradeCount = trades.filter(
    (t) => t.status === "FILLED" || t.status === "PARTIALLY_FILLED",
  ).length;

  return {
    totalReturnPct,
    winRate: pnls.length > 0 ? wins / pnls.length : 0,
    profitFactor,
    maxDrawdownPct,
    avgHoldingMs:
      holdingMs.length > 0 ? holdingMs.reduce((a, b) => a + b, 0) / holdingMs.length : 0,
    tradeCount,
    finalEquity,
    sharpe,
    sortino,
    calmar,
    baselineReturnPct,
  };
}
