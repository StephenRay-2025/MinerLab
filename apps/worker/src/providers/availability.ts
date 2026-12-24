import type { SourceId } from "@memelab/contracts";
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

/** 策略 A 唯一启用的采集目标：串行、低频（5 分钟一次，由 GitHub Actions 调度）。 */
export const ACTIVE_COLLECTION_TARGETS: readonly CollectionTarget[] = [
  { source: "dex_screener", symbol: "SOL" },
];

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
