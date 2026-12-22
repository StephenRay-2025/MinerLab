import {
  DEFAULT_WEIGHTS,
  type FeatureSnapshot,
  type ScoreComponent,
  type ScoreResult,
  type StrategyWeights,
} from "@memelab/contracts";

/**
 * Ring Score 加权评分 + Confidence 证据一致性（S003 / ADR-0004）。
 * 纯函数、可复现。Confidence 明确表示"证据一致性/置信程度"，**不是上涨概率**。
 */

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** 把指标原始值归一化到 0-100（按指标名约定口径）。 */
export function normalizeIndicator(name: string, raw: number): number {
  switch (name) {
    case "price_momentum":
      // -10%..+10% 映射到 0..100
      return clamp(((raw + 0.1) / 0.2) * 100, 0, 100);
    case "volume_trend":
    case "spread_quality":
    case "risk_safety":
      // 这些已经是 0-1 区间
      return clamp(raw * 100, 0, 100);
    default:
      return clamp(raw, 0, 100);
  }
}

/**
 * Confidence = 证据一致性（0-1），由三部分加权：
 * - 证据覆盖度：实际指标数 / 期望指标数
 * - 证据同意度：指标归一化值方向的一致性（都偏多或都偏空）
 * - 数据完整度：风险非 UNKNOWN 且指标非空
 * 明确：该值不表示任何上涨/下跌概率。
 */
export function computeConfidence(
  snapshot: FeatureSnapshot,
  components: ScoreComponent[],
): { value: number; basis: string } {
  const expected = 4;
  const coverage = components.length / expected;

  const directions = components.map((c) => (c.normalized >= 50 ? 1 : -1));
  const positives = directions.filter((d) => d > 0).length;
  const agreement =
    components.length > 0
      ? Math.max(positives, components.length - positives) / components.length
      : 0;

  const completeness =
    snapshot.riskVerdict === "UNKNOWN" || snapshot.riskVerdict === "REJECT"
      ? 0.5
      : components.length > 0
        ? 1
        : 0;

  const value = clamp(coverage * 0.4 + agreement * 0.4 + completeness * 0.2, 0, 1);
  const basis = `evidence coverage=${(coverage * 100).toFixed(0)}%, agreement=${(agreement * 100).toFixed(0)}%, data completeness=${(completeness * 100).toFixed(0)}% (confidence = evidence consistency, NOT probability of price rise)`;
  return { value, basis };
}

/** 纯函数评分：相同 snapshot + weights 必得相同结果。 */
export function computeRingScore(
  snapshot: FeatureSnapshot,
  weights: StrategyWeights = DEFAULT_WEIGHTS,
): ScoreResult {
  const components: ScoreComponent[] = [];

  for (const indicator of snapshot.indicators) {
    const weight = weights.weights[indicator.name] ?? 0;
    const normalized = normalizeIndicator(indicator.name, indicator.value);
    const contribution = weight * normalized;
    components.push({
      indicator: indicator.name,
      weight,
      normalized,
      contribution,
      explain: `${indicator.name}: raw=${indicator.value.toFixed(4)}, normalized=${normalized.toFixed(1)}, weight=${weight.toFixed(2)}, contribution=${contribution.toFixed(1)}. ${indicator.explain}`,
    });
  }

  const totalWeight = components.reduce((sum, c) => sum + c.weight, 0);
  const ringScore =
    totalWeight > 0
      ? clamp(components.reduce((sum, c) => sum + c.contribution, 0) / totalWeight, 0, 100)
      : 0;

  const confidence = computeConfidence(snapshot, components);

  return {
    ringScore,
    confidence: confidence.value,
    components,
    confidenceBasis: confidence.basis,
    strategyVersion: weights.strategyVersion,
  };
}
