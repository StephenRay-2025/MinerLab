import { z } from "zod";

/**
 * G3 组合级风控与 Kill Switch 契约（ADR-0013）。
 *
 * 约束：全部为 SIM_ONLY 模拟环境；限额以权益（equity）比例表示，
 * 任何数值均来自真实账户/仓位/账本统计，不臆造相关性或行情价格。
 */

/** 组合风控限额：所有比例字段取值 [0, 1]，0 表示该维度不启用。 */
export const portfolioRiskLimitsSchema = z.object({
  /** 单笔成交名义金额 / 权益上限。 */
  maxOrderNotionalPct: z.number().min(0).max(1),
  /** 单日累计成交名义金额 / 权益上限。 */
  maxDailyNotionalPct: z.number().min(0).max(1),
  /** 组合总敞口（各持仓 amount*avg_price 之和）/ 权益上限。 */
  maxTotalExposurePct: z.number().min(0).max(1),
  /** 单一标的敞口 / 权益上限（集中度）。 */
  maxSingleTokenPct: z.number().min(0).max(1),
  /** 同一相关性组敞口 / 权益上限；仅对显式声明 correlationGroup 的标的生效。 */
  maxCorrelatedGroupPct: z.number().min(0).max(1),
  /** 最大同时持仓标的数。 */
  maxPositions: z.number().int().min(1).max(1000),
  /** 单日已实现亏损 / 权益达到该比例后禁止新增买入（止损仍允许卖出减仓）。 */
  maxDailyLossPct: z.number().min(0).max(1),
  /** 单日已实现盈利 / 权益达到该比例时产生止盈告警（不阻断交易）。 */
  takeProfitPct: z.number().min(0).max(1),
});
export type PortfolioRiskLimits = z.infer<typeof portfolioRiskLimitsSchema>;

export const DEFAULT_PORTFOLIO_RISK_LIMITS: PortfolioRiskLimits = {
  maxOrderNotionalPct: 0.25,
  maxDailyNotionalPct: 1,
  maxTotalExposurePct: 0.8,
  maxSingleTokenPct: 0.35,
  maxCorrelatedGroupPct: 0.6,
  maxPositions: 8,
  maxDailyLossPct: 0.05,
  takeProfitPct: 0.1,
};

/** 组合风控拒绝原因（稳定错误码，稳定写入日志与响应，不含原始异常）。 */
export const portfolioRiskReasonSchema = z.enum([
  "KILL_SWITCH_ACTIVE",
  "INVALID_EQUITY",
  "MAX_ORDER_NOTIONAL",
  "MAX_DAILY_NOTIONAL",
  "MAX_TOTAL_EXPOSURE",
  "MAX_SINGLE_TOKEN",
  "MAX_CORRELATED_GROUP",
  "MAX_POSITIONS",
  "DAILY_STOP_LOSS",
  "DATA_CHAIN_UNAVAILABLE",
]);
export type PortfolioRiskReason = z.infer<typeof portfolioRiskReasonSchema>;

export const portfolioRiskAlertSchema = z.enum(["PORTFOLIO_TAKE_PROFIT"]);
export type PortfolioRiskAlert = z.infer<typeof portfolioRiskAlertSchema>;

export const portfolioRiskMetricsSchema = z.object({
  equity: z.number(),
  orderNotional: z.number(),
  exposureAfter: z.number(),
  tokenExposureAfter: z.number(),
  groupExposureAfter: z.number().nullable(),
  positionCountAfter: z.number().int().min(0),
  dailyNotionalAfter: z.number(),
  dailyRealizedPnl: z.number(),
  /** 数据链健康闸（ADR-0014）：false 表示当前无任何 healthy 行情源。 */
  dataChainHealthy: z.boolean(),
});
export type PortfolioRiskMetrics = z.infer<typeof portfolioRiskMetricsSchema>;

export const portfolioRiskDecisionSchema = z.object({
  allowed: z.boolean(),
  reasons: z.array(portfolioRiskReasonSchema),
  alerts: z.array(portfolioRiskAlertSchema),
  metrics: portfolioRiskMetricsSchema,
});
export type PortfolioRiskDecision = z.infer<typeof portfolioRiskDecisionSchema>;

export const killSwitchStateSchema = z.object({
  active: z.boolean(),
  reason: z.string().nullable(),
  activatedBy: z.string().nullable(),
  activatedAt: z.number().int().nullable(),
  releasedBy: z.string().nullable(),
  releasedAt: z.number().int().nullable(),
  updatedAt: z.number().int(),
});
export type KillSwitchState = z.infer<typeof killSwitchStateSchema>;

/** 限额版本记录：每次变更必须附证据与版本（CHARTER §2 第 6 条）。 */
export const portfolioRiskConfigSchema = z.object({
  version: z.number().int().min(1),
  limits: portfolioRiskLimitsSchema,
  evidence: z.string(),
  updatedAt: z.number().int(),
});
export type PortfolioRiskConfig = z.infer<typeof portfolioRiskConfigSchema>;

/** 显式相关性组配置：只由配置驱动，不自动推断资产相关性。 */
export const correlationGroupSchema = z.object({
  tokenId: z.string(),
  groupId: z.string(),
  evidence: z.string(),
  updatedAt: z.number().int(),
});
export type CorrelationGroup = z.infer<typeof correlationGroupSchema>;

/** 相关性组配置命令：全量替换映射，必须附证据与操作者。 */
export const correlationGroupCommandSchema = z.object({
  groups: z
    .array(
      z.object({
        tokenId: z.string().trim().min(1).max(120),
        groupId: z.string().trim().min(1).max(80),
      }),
    )
    .max(500),
  evidence: z.string().trim().min(4).max(500),
  actor: z.string().trim().min(1).max(80),
});
export type CorrelationGroupCommand = z.infer<typeof correlationGroupCommandSchema>;

export const portfolioRiskStatusSchema = z.object({
  status: z.enum(["ok", "halted"]),
  checkedAt: z.number().int(),
  simOnly: z.literal(true),
  killSwitch: killSwitchStateSchema,
  config: portfolioRiskConfigSchema,
  exposure: z.object({
    accountCount: z.number().int().min(0),
    totalExposure: z.number(),
    leverageRatio: z.number(),
    positions: z.array(
      z.object({
        accountId: z.string(),
        tokenId: z.string(),
        amount: z.number(),
        avgPrice: z.number(),
        value: z.number(),
      }),
    ),
  }),
  dailyStats: z.array(
    z.object({
      accountId: z.string(),
      dayKey: z.string(),
      notional: z.number(),
      realizedPnl: z.number(),
    }),
  ),
  reconciliation: z.object({
    consistent: z.boolean(),
    discrepancies: z.array(
      z.object({
        accountId: z.string(),
        cash: z.number(),
        ledgerSum: z.number(),
        discrepancy: z.number(),
      }),
    ),
  }),
  correlationGroups: z.array(correlationGroupSchema),
});
export type PortfolioRiskStatus = z.infer<typeof portfolioRiskStatusSchema>;

export const killSwitchCommandSchema = z.object({
  action: z.enum(["ACTIVATE", "RELEASE"]),
  /** 稳定原因码或人工说明；脱敏后写入 audit_log 与 incident_log。 */
  reason: z.string().trim().min(1).max(120).optional(),
  actor: z.string().trim().min(1).max(80),
});
export type KillSwitchCommand = z.infer<typeof killSwitchCommandSchema>;
