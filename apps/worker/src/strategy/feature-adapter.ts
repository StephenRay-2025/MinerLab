import type { FeatureSnapshot, RiskVerdict } from "@memelab/contracts";
import type { Ticker } from "@memelab/contracts";

/**
 * 市场专用特征适配层（S002）：把统一行情 + 风险结论规整为 FeatureSnapshot。
 * 纯函数，无 I/O；不同市场（CEX/Solana）使用各自的特征口径，但输出统一契约。
 */

export interface AdapterInput {
  tokenId: string;
  scope: "cex" | "solana";
  ticker: Ticker | null;
  riskVerdict: RiskVerdict;
  observedAt: number;
  /** 可选补充：与上一时点价格对比计算动量。 */
  previousPrice?: number | null;
}

const finite = (v: number | null | undefined): number | null =>
  v != null && Number.isFinite(v) ? v : null;

/** CEX 特征：动量、成交量趋势、价差质量、风险安全度。 */
export function adaptCexFeatures(input: AdapterInput): FeatureSnapshot {
  const indicators: FeatureSnapshot["indicators"] = [];
  const t = input.ticker;

  const price = finite(t?.last ?? null);
  const prev = finite(input.previousPrice);
  if (price != null && prev != null && prev > 0) {
    const momentum = (price - prev) / prev;
    indicators.push({
      name: "price_momentum",
      value: momentum,
      explain: `Price change vs previous snapshot: ${(momentum * 100).toFixed(2)}%`,
    });
  }

  const volume = finite(t?.volume ?? t?.quoteVolume ?? null);
  if (volume != null && volume > 0) {
    // 归一化成交量（对数缩放，避免量纲差异）。
    indicators.push({
      name: "volume_trend",
      value: Math.log10(volume + 1) / 10,
      explain: `Log-scaled volume: ${volume.toFixed(2)}`,
    });
  }

  if (t?.bid != null && t?.ask != null && finite(t.bid) && finite(t.ask) && t.last > 0) {
    const spread = (t.ask - t.bid) / t.last;
    indicators.push({
      name: "spread_quality",
      value: Math.max(0, 1 - spread * 100),
      explain: `Spread quality (1 - spread%): ${(spread * 100).toFixed(3)}%`,
    });
  }

  indicators.push({
    name: "risk_safety",
    value: riskSafety(input.riskVerdict),
    explain: `Risk verdict ${input.riskVerdict} mapped to safety score`,
  });

  return {
    snapshotId: crypto.randomUUID(),
    tokenId: input.tokenId,
    scope: "cex",
    timestamp: input.observedAt,
    indicators,
    riskVerdict: input.riskVerdict,
    sourceRefs: t ? [`ticker:${t.source}`] : [],
  };
}

/** Solana 特征：价格动量（来自聚合源）、流动性趋势、风险安全度。 */
export function adaptSolanaFeatures(input: AdapterInput): FeatureSnapshot {
  const indicators: FeatureSnapshot["indicators"] = [];
  const t = input.ticker;

  const price = finite(t?.last ?? null);
  const prev = finite(input.previousPrice);
  if (price != null && prev != null && prev > 0) {
    const momentum = (price - prev) / prev;
    indicators.push({
      name: "price_momentum",
      value: momentum,
      explain: `Price change vs previous snapshot: ${(momentum * 100).toFixed(2)}%`,
    });
  }

  const liquidity = finite(t?.quoteVolume ?? null);
  if (liquidity != null && liquidity > 0) {
    indicators.push({
      name: "volume_trend",
      value: Math.log10(liquidity + 1) / 10,
      explain: `Log-scaled liquidity/volume: ${liquidity.toFixed(2)}`,
    });
  }

  indicators.push({
    name: "spread_quality",
    value: 0.5, // Solana 无订单簿价差，保守中立值，不臆造。
    explain: "Solana AMM has no order-book spread; neutral value used",
  });
  indicators.push({
    name: "risk_safety",
    value: riskSafety(input.riskVerdict),
    explain: `Risk verdict ${input.riskVerdict} mapped to safety score`,
  });

  return {
    snapshotId: crypto.randomUUID(),
    tokenId: input.tokenId,
    scope: "solana",
    timestamp: input.observedAt,
    indicators,
    riskVerdict: input.riskVerdict,
    sourceRefs: t ? [`ticker:${t.source}`] : [],
  };
}

/** 风险结论 -> 安全度（0-1）。REJECT/UNKNOWN 保守化，不给高分。 */
export function riskSafety(verdict: RiskVerdict): number {
  switch (verdict) {
    case "PASS":
      return 1;
    case "WARNING":
      return 0.6;
    case "UNKNOWN":
      return 0.4;
    case "REJECT":
      return 0;
  }
}

export function adaptFeatures(input: AdapterInput): FeatureSnapshot {
  return input.scope === "cex" ? adaptCexFeatures(input) : adaptSolanaFeatures(input);
}
