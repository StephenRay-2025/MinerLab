import {
  DEFAULT_WEIGHTS,
  type FeatureSnapshot,
  type RejectReason,
  type RiskVerdict,
  type Signal,
  type Ticker,
} from "@memelab/contracts";
import {
  getLatestStrategyWeights,
  insertRejectReason,
  insertSignal,
  insertSignalOutcome,
  saveFeatureSnapshot,
  saveScoreEvaluation,
  saveStrategyVersion,
} from "../repositories/signals";
import { adaptFeatures, type AdapterInput } from "../strategy/feature-adapter";
import { computeRingScore } from "../strategy/ring-score";
import { defaultStrategy } from "../strategy/default-strategy";

export interface SignalServiceOptions {
  db: D1Database;
  now: () => number;
  /** confirm 闸门：返回 false 则拒绝信号（如点位不足、外部闸门）。默认 true。 */
  confirm?: (signal: Signal) => boolean;
}

export interface SignalTargets {
  tokenId: string;
  scope: "cex" | "solana";
  ticker: Ticker | null;
  riskVerdict: RiskVerdict;
  previousPrice?: number | null;
}

export interface SignalPipelineResult {
  snapshot: FeatureSnapshot;
  ringScore: number;
  confidence: number;
  signals: Signal[];
  rejects: RejectReason[];
  shadowRecorded: boolean;
}

/** 确保默认权重已加载（幂等）。 */
export async function ensureDefaultWeights(db: D1Database, now: number): Promise<void> {
  const existing = await getLatestStrategyWeights(db, now);
  if (existing) return;
  await saveStrategyVersion(db, DEFAULT_WEIGHTS, now);
}

/**
 * 信号流水线（S004-S006 / ADR-0004）：
 * 适配特征 -> 快照落库 -> Ring Score -> 三阶段信号 -> 风险闸门/confirm/去重 -> 影子表现记录。
 * 纯影子运行：只写 signal/signal_outcome，不产生任何交易。
 */
export async function runSignalPipeline(
  target: SignalTargets,
  options: SignalServiceOptions,
): Promise<SignalPipelineResult> {
  const { db, now } = options;
  await ensureDefaultWeights(db, now());
  const weights = (await getLatestStrategyWeights(db, now())) ?? DEFAULT_WEIGHTS;

  const adapterInput: AdapterInput = {
    tokenId: target.tokenId,
    scope: target.scope,
    ticker: target.ticker,
    riskVerdict: target.riskVerdict,
    observedAt: now(),
    previousPrice: target.previousPrice,
  };
  const snapshot = adaptFeatures(adapterInput);
  await saveFeatureSnapshot(db, snapshot);

  const score = computeRingScore(snapshot, weights);
  await saveScoreEvaluation(db, snapshot.snapshotId, target.tokenId, score, now());

  const signals: Signal[] = [];
  const rejects: RejectReason[] = [];
  const reject = (reason: string, stage: RejectReason["stage"]): void => {
    rejects.push({
      tokenId: target.tokenId,
      reason,
      stage,
      strategyVersion: weights.strategyVersion,
      observedAt: now(),
    });
  };

  // 风险硬闸门：REJECT 标的不产生任何买入信号。
  if (target.riskVerdict === "REJECT") {
    reject("Risk verdict REJECT: buy signals disabled", "risk_gate");
  }

  const entry = defaultStrategy.populateEntryTrend(
    snapshot,
    score,
    weights.entryThreshold,
    weights.confidenceMin,
  );
  if (entry) {
    const confirmed = options.confirm ? options.confirm(entry) : true;
    if (!confirmed) {
      reject("Confirm gate rejected signal", "confirm");
    } else {
      const inserted = await insertSignal(db, entry);
      if (!inserted) {
        reject("Duplicate signal for dedupe key", "dedupe");
      } else {
        signals.push(entry);
      }
    }
  } else if (target.riskVerdict !== "REJECT") {
    reject(
      `Entry threshold not met (score=${score.ringScore.toFixed(1)}, min=${weights.entryThreshold}, confidence=${score.confidence.toFixed(2)})`,
      "threshold",
    );
  }

  // 风险硬闸门同样禁止 REJECT 标的产生任何卖出信号（保守：不基于被拒标的下结论）。
  if (target.riskVerdict === "REJECT") {
    // 已在上文记录 risk_gate 拒绝原因，此处不再产出信号。
  } else {
    const exit = defaultStrategy.populateExitTrend(snapshot, score, weights.exitThreshold);
    if (exit) {
      const inserted = await insertSignal(db, exit);
      if (inserted) signals.push(exit);
      else reject("Duplicate exit signal", "dedupe");
    }
  }

  for (const reason of rejects) await insertRejectReason(db, reason);

  // 影子运行：为每个信号记录产生时点价格与后续表现占位（当前无后续价格，记 null）。
  let shadowRecorded = false;
  for (const signal of signals) {
    await insertSignalOutcome(db, {
      signalId: signal.signalId,
      observedAt: now(),
      priceAtSignal: target.ticker?.last ?? null,
      priceAfter: null,
      note: "Shadow run only; no trade executed. price_after to be filled by backtest (v0.8.0).",
    });
    shadowRecorded = true;
  }

  return {
    snapshot,
    ringScore: score.ringScore,
    confidence: score.confidence,
    signals,
    rejects,
    shadowRecorded,
  };
}
