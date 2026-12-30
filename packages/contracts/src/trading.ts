import { z } from "zod";

/**
 * 模拟交易契约（v0.6.0 / ADR-0005）。
 * 全部为 SIMULATION：无真实下单、无 API Key、无私钥、无链上广播。
 */

export const orderStatusSchema = z.enum([
  "PENDING_CREATE",
  "OPEN",
  "PARTIALLY_FILLED",
  "FILLED",
  "CANCELED",
  "FAILED",
  "PENDING_CANCEL",
]);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const orderSideSchema = z.enum(["BUY", "SELL"]);
export type OrderSide = z.infer<typeof orderSideSchema>;

export const simAccountSchema = z.object({
  accountId: z.string(),
  baseCurrency: z.string(),
  cash: z.number(),
  lockedCash: z.number(),
  realizedPnl: z.number(),
  updatedAt: z.number().int(),
});
export type SimAccount = z.infer<typeof simAccountSchema>;

export const ledgerTypeSchema = z.enum([
  "DEPOSIT",
  "TRADE_DEBIT",
  "TRADE_CREDIT",
  "FEE",
  "LOCK",
  "UNLOCK",
  "REALIZED_PNL",
]);
export type LedgerType = z.infer<typeof ledgerTypeSchema>;

export const ledgerEntrySchema = z.object({
  id: z.string(),
  accountId: z.string(),
  type: ledgerTypeSchema,
  amount: z.number(),
  currency: z.string(),
  refId: z.string(),
  memo: z.string(),
  createdAt: z.number().int(),
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

export const simOrderSchema = z.object({
  orderId: z.string(),
  clientOrderId: z.string(),
  accountId: z.string(),
  tokenId: z.string(),
  scope: z.enum(["cex", "solana"]),
  side: orderSideSchema,
  status: orderStatusSchema,
  price: z.number(),
  amount: z.number(),
  filled: z.number(),
  fee: z.number(),
  strategyVersion: z.string(),
  signalId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});
export type SimOrder = z.infer<typeof simOrderSchema>;

export const fillSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  tradeId: z.string(),
  price: z.number(),
  amount: z.number(),
  fee: z.number(),
  liquidity: z.number().nullable(),
  createdAt: z.number().int(),
});
export type Fill = z.infer<typeof fillSchema>;

export const positionSchema = z.object({
  tokenId: z.string(),
  accountId: z.string(),
  amount: z.number(),
  avgPrice: z.number(),
  realizedPnl: z.number(),
  updatedAt: z.number().int(),
});
export type Position = z.infer<typeof positionSchema>;

export const auditActionSchema = z.enum([
  "ORDER_CREATE",
  "ORDER_FILL",
  "ORDER_CANCEL",
  "ORDER_FAIL",
  "LEDGER_POST",
  "RECONCILE",
  "KILL_SWITCH_ACTIVATE",
  "KILL_SWITCH_RELEASE",
  "RISK_LIMITS_UPDATE",
]);
export type AuditAction = z.infer<typeof auditActionSchema>;

export const auditLogSchema = z.object({
  id: z.string(),
  action: auditActionSchema,
  entityType: z.string(),
  entityId: z.string(),
  detail: z.string(),
  createdAt: z.number().int(),
});
export type AuditLog = z.infer<typeof auditLogSchema>;

/** 风控参数：止损/止盈/超时/仓位限制。 */
export const riskLimitsSchema = z.object({
  stopLossPct: z.number().min(0),
  takeProfitPct: z.number().min(0),
  maxPositionPct: z.number().min(0).max(1),
  orderTimeoutMs: z.number().int().min(0),
  feeMaker: z.number().min(0),
  feeTaker: z.number().min(0),
  feeFlat: z.number().min(0),
});
export type RiskLimits = z.infer<typeof riskLimitsSchema>;

export const DEFAULT_RISK_LIMITS: RiskLimits = {
  stopLossPct: 0.05,
  takeProfitPct: 0.1,
  maxPositionPct: 0.2,
  orderTimeoutMs: 600_000,
  feeMaker: 0.001,
  feeTaker: 0.002,
  feeFlat: 0,
};

/** 合法状态转换（订单状态机）。 */
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PENDING_CREATE: ["OPEN", "FAILED"],
  OPEN: ["PARTIALLY_FILLED", "FILLED", "PENDING_CANCEL", "CANCELED", "FAILED"],
  PARTIALLY_FILLED: ["PARTIALLY_FILLED", "FILLED", "PENDING_CANCEL", "CANCELED"],
  PENDING_CANCEL: ["CANCELED", "FILLED"],
  FILLED: [],
  CANCELED: [],
  FAILED: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

/** 断言状态转换合法；非法转换抛错（由服务层捕获为受控结果）。 */
export function assertTransition(from: OrderStatus, to: OrderStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid order transition: ${from} -> ${to}`);
  }
}

/** SIM_ONLY 守卫标记：任何真实交易路径都必须先调用此守卫并被拒绝。 */
export const SIM_ONLY = "SIMULATION_ONLY_NO_REAL_ORDERS" as const;
