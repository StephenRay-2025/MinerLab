import {
  DEFAULT_STRATEGY_VERSION,
  type FeatureSnapshot,
  type IndicatorValue,
  type ScoreResult,
  type Signal,
} from "@memelab/contracts";

/**
 * 默认三阶段策略（S004 / ADR-0004）：借鉴 Freqtrade 接口契约的纯函数实现。
 * - populateIndicators：特征适配层已产出，此处做恒等/校验（保留接口契约）。
 * - populateEntryTrend / populateExitTrend：基于 Ring Score 与阈值生成信号候选，
 *   风险硬约束（REJECT）由编排层前置拦截，不在此产生买入信号。
 */

export const defaultStrategy = {
  strategyVersion: DEFAULT_STRATEGY_VERSION,

  populateIndicators(snapshot: FeatureSnapshot): IndicatorValue[] {
    return snapshot.indicators;
  },

  populateEntryTrend(
    snapshot: FeatureSnapshot,
    score: ScoreResult,
    entryThreshold: number,
    confidenceMin: number,
  ): Signal | null {
    if (snapshot.riskVerdict === "REJECT") return null;
    if (score.ringScore < entryThreshold) return null;
    if (score.confidence < confidenceMin) return null;

    return {
      signalId: crypto.randomUUID(),
      tokenId: snapshot.tokenId,
      scope: snapshot.scope,
      action: "BUY",
      direction: "long",
      tag: "ring_score_entry",
      dedupeKey: `${snapshot.tokenId}:BUY:${score.strategyVersion}`,
      ringScore: score.ringScore,
      confidence: score.confidence,
      snapshotId: snapshot.snapshotId,
      strategyVersion: score.strategyVersion,
      createdAt: snapshot.timestamp,
    };
  },

  populateExitTrend(
    snapshot: FeatureSnapshot,
    score: ScoreResult,
    exitThreshold: number,
  ): Signal | null {
    if (score.ringScore > exitThreshold) return null;
    return {
      signalId: crypto.randomUUID(),
      tokenId: snapshot.tokenId,
      scope: snapshot.scope,
      action: "SELL",
      direction: "long",
      tag: "ring_score_exit",
      dedupeKey: `${snapshot.tokenId}:SELL:${score.strategyVersion}`,
      ringScore: score.ringScore,
      confidence: score.confidence,
      snapshotId: snapshot.snapshotId,
      strategyVersion: score.strategyVersion,
      createdAt: snapshot.timestamp,
    };
  },
};

export type DefaultStrategy = typeof defaultStrategy;
