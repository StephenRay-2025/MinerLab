import { SOURCE_ASSET_CLASS, type AssetClass, type SourceId } from "@memelab/contracts";
import type { CollectionTarget } from "../services/market-collector";

/**
 * 策略 A（2026-12-23 边缘实测）：Cloudflare 边缘出口 IP 被部分上游封锁，
 * 仅 DEX Screener 在串行低频下稳定可用（5/5 200，4–7ms）；
 * GeckoTerminal 免费额度 429 要求付费。统一在此声明，不散落在调度器与端点。
 *
 * 待策略 C（GitHub Actions 出口探测，见 docs/phases/v0.9.0/EGRESS_PROBE.md）
 * 实测后，可据此表恢复被封锁源的采集，无需改动业务逻辑。
 */
export type EdgeAvailability = "enabled" | "blocked";

export interface SourceAvailability {
  source: SourceId;
  availability: EdgeAvailability;
  /** 稳定错误码，写入 source_status.last_error_code，不含堆栈或上游原文。 */
  reasonCode: string | null;
  evidence: string;
}

export const SOURCE_AVAILABILITY: readonly SourceAvailability[] = [
  {
    source: "binance",
    availability: "blocked",
    reasonCode: "UPSTREAM_IP_BLOCKED",
    evidence: "Cloudflare edge 403 HTML (HTTP 200 via local proxy)",
  },
  {
    source: "bitget",
    availability: "blocked",
    reasonCode: "UPSTREAM_IP_BLOCKED",
    evidence: 'Cloudflare edge 403 {"cloudflare":"block"}',
  },
  {
    source: "dex_screener",
    availability: "enabled",
    reasonCode: null,
    evidence: "Cloudflare edge serial 5/5 HTTP 200, 4-7ms",
  },
  {
    source: "geckoterminal",
    availability: "blocked",
    reasonCode: "UPSTREAM_RATE_LIMIT",
    evidence: "Cloudflare edge 429 requires paid plan",
  },
  {
    source: "solana_rpc",
    availability: "blocked",
    reasonCode: "UPSTREAM_IP_BLOCKED",
    evidence: "Cloudflare edge 403 IP/provider blocked",
  },
];

/**
 * 策略 C（2026-12-24，ADR-0010）：被封源改由 GitHub Actions 独立出口采集，
 * 通过 POST /api/internal/ingest 签名回推；Worker 只承担边缘可用的 DEX Screener。
 * 设为 true 时 Worker 不再覆盖被封源状态，避免与 Actions 回推产生状态抖动。
 * 回退策略 A：改为 false（恢复每轮标记 blocked 源为 down）。
 */
export const EGRESS_COLLECTION_ENABLED = true;

/** 策略 A 唯一启用的 Worker 采集目标：串行、低频（5 分钟一次，由 GitHub Actions 调度）。 */
export const ACTIVE_COLLECTION_TARGETS: readonly CollectionTarget[] = [
  { source: "dex_screener", symbol: "SOL" },
];

/** 由 GitHub Actions 出口采集的目标（Worker 直连被封或受限的源）。 */
export const EGRESS_COLLECTION_TARGETS: readonly CollectionTarget[] = [
  { source: "binance", symbol: "BTC/USDT" },
  { source: "binance", symbol: "ETH/USDT" },
  { source: "bitget", symbol: "BTC/USDT" },
  { source: "geckoterminal", symbol: "SOL" },
  { source: "solana_rpc", symbol: "So11111111111111111111111111111111111111112" },
];

export function egressCollectionTargets(): CollectionTarget[] {
  return EGRESS_COLLECTION_TARGETS.map((target) => ({ ...target }));
}

/**
 * G1 多资产扩展目标（ADR-0011）：保留旧 5 目标函数语义不变，新增全量出口目标供
 * `scripts/egress-collector.ts` 串行采集并通过 HMAC 回推。
 * 四对指定虚拟币纳入 `CRYPTO_PAIR_TARGETS`；上游未挂牌者如实报 SYMBOL_NOT_FOUND。
 */
export type MultiAssetCollectionTarget = CollectionTarget & { assetClass: AssetClass };

export const CRYPTO_PAIR_TARGETS: readonly MultiAssetCollectionTarget[] = [
  { source: "bitget", symbol: "PRL/USDT", assetClass: "crypto_spot" },
  { source: "bitget", symbol: "PRL/BTC", assetClass: "crypto_spot" },
  { source: "bitget", symbol: "ETH/USDT", assetClass: "crypto_spot" },
  { source: "bitget", symbol: "QUANTUS/USDT", assetClass: "crypto_spot" },
  { source: "binance", symbol: "ETH/USDT", assetClass: "crypto_spot" },
  { source: "gateio", symbol: "PRL/USDT", assetClass: "crypto_spot" },
  { source: "gateio", symbol: "ETH/USDT", assetClass: "crypto_spot" },
  { source: "mexc", symbol: "PRL/USDT", assetClass: "crypto_spot" },
  { source: "mexc", symbol: "ETH/USDT", assetClass: "crypto_spot" },
  // SafeTrade 于 2026-10-18 将 PRL 更名为 PEARL，且挂牌 QUANTUS/USDT；
  // 由 Provider 将 PRL/* 映射为 pearlusdt/pearlbtc，如实返回上游 PEARL 代码。
  { source: "safetrade", symbol: "PRL/USDT", assetClass: "crypto_spot" },
  { source: "safetrade", symbol: "PRL/BTC", assetClass: "crypto_spot" },
  { source: "safetrade", symbol: "QUANTUS/USDT", assetClass: "crypto_spot" },
  { source: "safetrade", symbol: "QTC/USDT", assetClass: "crypto_spot" },
];

export const MULTI_ASSET_EGRESS_TARGETS: readonly MultiAssetCollectionTarget[] = [
  ...CRYPTO_PAIR_TARGETS,
  { source: "binance_futures", symbol: "BTC/USDT", assetClass: "crypto_perp" },
  { source: "bitget_futures", symbol: "BTC/USDT", assetClass: "crypto_perp" },
  { source: "okx_swap", symbol: "BTC-USDT-SWAP", assetClass: "crypto_perp" },
  { source: "yahoo_finance", symbol: "AAPL", assetClass: "equity" },
  { source: "cnbc_quote", symbol: "AAPL", assetClass: "equity" },
  { source: "twelve_data", symbol: "AAPL", assetClass: "equity" },
  { source: "deribit", symbol: "BTC-30DEC26-48000-C", assetClass: "derivative" },
  { source: "okx_options", symbol: "BTC-USD-261230-48000-C", assetClass: "derivative" },
];

export function cryptoPairTargets(): MultiAssetCollectionTarget[] {
  return CRYPTO_PAIR_TARGETS.map((target) => ({ ...target }));
}

export function multiAssetEgressTargets(): MultiAssetCollectionTarget[] {
  return MULTI_ASSET_EGRESS_TARGETS.map((target) => ({ ...target }));
}

export function allEgressCollectionTargets(): MultiAssetCollectionTarget[] {
  return [
    ...EGRESS_COLLECTION_TARGETS.map((target) => ({
      ...target,
      assetClass: SOURCE_ASSET_CLASS[target.source],
    })),
    ...MULTI_ASSET_EGRESS_TARGETS.map((target) => ({ ...target })),
  ];
}

export function activeCollectionTargets(): CollectionTarget[] {
  return ACTIVE_COLLECTION_TARGETS.map((target) => ({ ...target }));
}

export function blockedSources(): ReadonlyArray<{
  source: SourceId;
  reasonCode: string;
}> {
  return SOURCE_AVAILABILITY.filter(
    (item): item is SourceAvailability & { reasonCode: string } =>
      item.availability === "blocked" && item.reasonCode !== null,
  ).map((item) => ({ source: item.source, reasonCode: item.reasonCode }));
}
