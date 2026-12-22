import { z } from "zod";

/**
 * 代币与交易池发现模型（v0.3.0 / ADR-0002）。
 * Token 以 mint 唯一；Pool 以 pair+DEX+programId+地址标识；一币多池用多对多关联。
 * 所有候选都可追溯来源与 provenance（live/backfill），不伪造已连接状态。
 */

export const provenanceSchema = z.enum(["live", "backfill"]);
export type Provenance = z.infer<typeof provenanceSchema>;

export const entityStatusSchema = z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]);
export type EntityStatus = z.infer<typeof entityStatusSchema>;

export const marketScopeSchema = z.enum(["cex", "solana"]);
export type MarketScope = z.infer<typeof marketScopeSchema>;

/** Token：CEX 用 symbol（如 BTC）作为逻辑 id；Solana 用 mint 地址。 */
export const tokenSchema = z.object({
  token_id: z.string(),
  scope: marketScopeSchema,
  symbol: z.string(),
  name: z.string().nullable(),
  mint: z.string().nullable(),
  decimals: z.number().int().nullable(),
  source: z.string(),
  provenance: provenanceSchema,
  status: entityStatusSchema,
  first_seen_at: z.number().int(),
  last_seen_at: z.number().int(),
  metadata_json: z.string().nullable(),
});
export type Token = z.infer<typeof tokenSchema>;

/** Pool：CEX 用交易对，Solana 用 pair 地址；program_id 仅 Solana 有。 */
export const poolSchema = z.object({
  pool_id: z.string(),
  scope: marketScopeSchema,
  address: z.string(),
  dex: z.string(),
  program_id: z.string().nullable(),
  base_token_id: z.string(),
  quote_token_id: z.string(),
  liquidity_usd: z.number().nullable(),
  source: z.string(),
  provenance: provenanceSchema,
  status: entityStatusSchema,
  first_seen_at: z.number().int(),
  last_seen_at: z.number().int(),
  metadata_json: z.string().nullable(),
});
export type Pool = z.infer<typeof poolSchema>;

/** 一币多池关联；is_primary 标记流动性最高的主池。 */
export const tokenPoolSchema = z.object({
  token_id: z.string(),
  pool_id: z.string(),
  is_primary: z.boolean(),
  linked_at: z.number().int(),
});
export type TokenPool = z.infer<typeof tokenPoolSchema>;

export const lifecycleEventTypeSchema = z.enum([
  "DISCOVERED",
  "UPDATED",
  "DEACTIVATED",
  "ARCHIVED",
]);
export type LifecycleEventType = z.infer<typeof lifecycleEventTypeSchema>;

export const lifecycleEventSchema = z.object({
  id: z.string(),
  entity_type: z.enum(["token", "pool"]),
  entity_id: z.string(),
  event_type: lifecycleEventTypeSchema,
  detail: z.string().nullable(),
  observed_at: z.number().int(),
});
export type LifecycleEvent = z.infer<typeof lifecycleEventSchema>;

/** 发现游标：每种来源独立记录 last_slot / offset，支持断点续跑。 */
export const discoveryCursorSchema = z.object({
  source: z.string(),
  cursor_type: z.enum(["slot", "offset", "page"]),
  cursor_value: z.string(),
  updated_at: z.number().int(),
});
export type DiscoveryCursor = z.infer<typeof discoveryCursorSchema>;

/** 发现候选：发现器输出的中间结果，尚未落库。 */
export const discoveryCandidateSchema = z.object({
  scope: marketScopeSchema,
  symbol: z.string(),
  name: z.string().nullable(),
  mint: z.string().nullable(),
  decimals: z.number().int().nullable(),
  pool: z
    .object({
      address: z.string(),
      dex: z.string(),
      program_id: z.string().nullable(),
      quote_symbol: z.string(),
      liquidity_usd: z.number().nullable(),
    })
    .nullable(),
  source: z.string(),
});
export type DiscoveryCandidate = z.infer<typeof discoveryCandidateSchema>;

/** Reaper 归档阈值：流动性低于该值的池标记 INACTIVE。 */
export const REAPER_MIN_LIQUIDITY_USD = 5_000;

/** 主池选择：给定同一 token 的池，返回流动性最高者（缺失流动性视为 0）。 */
export function selectPrimaryPool<T extends { pool_id: string; liquidity_usd: number | null }>(
  pools: T[],
): T | null {
  if (pools.length === 0) return null;
  return pools.reduce((best, current) =>
    (current.liquidity_usd ?? 0) > (best.liquidity_usd ?? 0) ? current : best,
  );
}
