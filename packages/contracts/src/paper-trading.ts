import { z } from "zod";
import { orderSideSchema, simAccountSchema, simOrderSchema } from "./trading";

/**
 * 个人模拟盘执行契约（AlphaEngine G4 / ENG-1～ENG-5）：
 * 全部为 SIMULATION，无真实交易端点、无 API Key、无资金划转。
 */

export const paperBaselineSchema = z.object({
  id: z.literal("global"),
  accountId: z.string(),
  initialCash: z.number().positive(),
  feeMaker: z.number().min(0),
  feeTaker: z.number().min(0),
  feeFlat: z.number().min(0),
  slippageBps: z.number().min(0).max(1000),
  evidence: z.string(),
  version: z.number().int().positive(),
  updatedAt: z.number().int(),
});
export type PaperBaseline = z.infer<typeof paperBaselineSchema>;

/** 虚拟资金与费用基线变更：必须附证据与操作者（章程 §2 第 6 条）。 */
export const paperBaselineCommandSchema = z.object({
  accountId: z.string().trim().min(1).max(80),
  initialCash: z.number().positive().max(1_000_000_000),
  feeMaker: z.number().min(0).max(0.1),
  feeTaker: z.number().min(0).max(0.1),
  feeFlat: z.number().min(0).max(1000),
  slippageBps: z.number().min(0).max(1000),
  evidence: z.string().trim().min(4).max(500),
  actor: z.string().trim().min(1).max(80),
});
export type PaperBaselineCommand = z.infer<typeof paperBaselineCommandSchema>;

export const paperOrderCommandSchema = z.object({
  clientOrderId: z.string().trim().min(1).max(120),
  tokenId: z.string().trim().min(1).max(120),
  scope: z.enum(["cex", "solana"]),
  side: orderSideSchema,
  price: z.number().positive(),
  amount: z.number().positive(),
  strategyVersion: z.string().trim().min(1).max(80),
  signalId: z.string().nullable().optional(),
  orderBook: z
    .array(z.tuple([z.number().positive(), z.number().positive()]))
    .max(50)
    .optional(),
  quotePrice: z.number().positive().optional(),
  liquidityUsd: z.number().positive().nullable().optional(),
});
export type PaperOrderCommand = z.infer<typeof paperOrderCommandSchema>;

export const paperMatchSummarySchema = z.object({
  status: z.enum(["FILLED", "PARTIALLY_FILLED", "FAILED"]),
  filledAmount: z.number(),
  avgPrice: z.number(),
  totalFee: z.number(),
  fillCount: z.number().int().min(0),
  basis: z.string(),
});
export type PaperMatchSummary = z.infer<typeof paperMatchSummarySchema>;

export const paperOrderResultSchema = z.object({
  order: simOrderSchema.nullable(),
  match: paperMatchSummarySchema.nullable(),
  duplicate: z.boolean(),
  reason: z.string().nullable(),
});
export type PaperOrderResult = z.infer<typeof paperOrderResultSchema>;

export const paperOrderEventSchema = z.object({
  id: z.string(),
  clientOrderId: z.string(),
  tokenId: z.string(),
  side: orderSideSchema,
  status: z.string(),
  reason: z.string().nullable(),
  signalId: z.string().nullable(),
  strategyVersion: z.string(),
  createdAt: z.number().int(),
});
export type PaperOrderEvent = z.infer<typeof paperOrderEventSchema>;

export const paperCycleSummarySchema = z.object({
  checkedAt: z.number().int(),
  signalsEvaluated: z.number().int().min(0),
  ordersSubmitted: z.number().int().min(0),
  ordersFilled: z.number().int().min(0),
  rejected: z.number().int().min(0),
  reasons: z.array(z.string()),
});
export type PaperCycleSummary = z.infer<typeof paperCycleSummarySchema>;

export const paperStatusSchema = z.object({
  baseline: paperBaselineSchema,
  account: simAccountSchema.nullable(),
  reconciliation: z.object({
    consistent: z.boolean(),
    cash: z.number(),
    ledgerSum: z.number(),
    discrepancy: z.number(),
  }),
  recentEvents: z.array(paperOrderEventSchema),
  recentOrders: z.array(simOrderSchema),
  liveStrategies: z.array(
    z.object({
      strategyId: z.string(),
      version: z.string(),
      decisions: z.number().int().min(0),
    }),
  ),
});
export type PaperStatus = z.infer<typeof paperStatusSchema>;
