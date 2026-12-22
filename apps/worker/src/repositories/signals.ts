import type {
  FeatureSnapshot,
  RejectReason,
  ScoreResult,
  Signal,
  SignalOutcome,
  StrategyWeights,
} from "@memelab/contracts";

/** signals 仓储层：快照、评分、信号、拒绝原因、影子表现落库与查询。 */

export async function saveStrategyVersion(
  db: D1Database,
  weights: StrategyWeights,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO strategy_version (strategy_version, effective_at, weights_json, description)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(strategy_version) DO UPDATE SET effective_at = excluded.effective_at,
         weights_json = excluded.weights_json`,
    )
    .bind(
      weights.strategyVersion,
      now,
      JSON.stringify(weights),
      `${weights.strategyVersion} strategy`,
    )
    .run();
}

export async function getLatestStrategyWeights(
  db: D1Database,
  now: number,
): Promise<StrategyWeights | null> {
  const row = await db
    .prepare(
      "SELECT weights_json FROM strategy_version WHERE effective_at <= ? ORDER BY effective_at DESC, strategy_version DESC LIMIT 1",
    )
    .bind(now)
    .first<{ weights_json: string }>();
  return row ? (JSON.parse(row.weights_json) as StrategyWeights) : null;
}

export async function saveFeatureSnapshot(
  db: D1Database,
  snapshot: FeatureSnapshot,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO feature_snapshot
       (snapshot_id, token_id, scope, timestamp, indicators_json, risk_verdict, source_refs, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      snapshot.snapshotId,
      snapshot.tokenId,
      snapshot.scope,
      snapshot.timestamp,
      JSON.stringify(snapshot.indicators),
      snapshot.riskVerdict,
      JSON.stringify(snapshot.sourceRefs),
      snapshot.timestamp,
    )
    .run();
}

export async function saveScoreEvaluation(
  db: D1Database,
  snapshotId: string,
  tokenId: string,
  score: ScoreResult,
  now: number,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO score_evaluation
       (id, snapshot_id, token_id, ring_score, confidence, confidence_basis, components_json, strategy_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      snapshotId,
      tokenId,
      score.ringScore,
      score.confidence,
      score.confidenceBasis,
      JSON.stringify(score.components),
      score.strategyVersion,
      now,
    )
    .run();
}

/** 信号去重：dedupe_key 唯一；重复返回 false，不产生新行。 */
export async function insertSignal(db: D1Database, signal: Signal): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO signal
       (signal_id, token_id, scope, action, direction, tag, dedupe_key, ring_score, confidence,
        snapshot_id, strategy_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      signal.signalId,
      signal.tokenId,
      signal.scope,
      signal.action,
      signal.direction,
      signal.tag,
      signal.dedupeKey,
      signal.ringScore,
      signal.confidence,
      signal.snapshotId,
      signal.strategyVersion,
      signal.createdAt,
    )
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

export async function insertRejectReason(db: D1Database, reason: RejectReason): Promise<void> {
  await db
    .prepare(
      `INSERT INTO reject_reason (id, token_id, reason, stage, strategy_version, observed_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      reason.tokenId,
      reason.reason,
      reason.stage,
      reason.strategyVersion,
      reason.observedAt,
    )
    .run();
}

export async function insertSignalOutcome(db: D1Database, outcome: SignalOutcome): Promise<void> {
  await db
    .prepare(
      `INSERT INTO signal_outcome (signal_id, observed_at, price_at_signal, price_after, note)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(signal_id) DO UPDATE SET observed_at = excluded.observed_at,
         price_at_signal = excluded.price_at_signal, price_after = excluded.price_after, note = excluded.note`,
    )
    .bind(
      outcome.signalId,
      outcome.observedAt,
      outcome.priceAtSignal,
      outcome.priceAfter,
      outcome.note,
    )
    .run();
}

export async function getSignalTrace(
  db: D1Database,
  signalId: string,
): Promise<{
  signal: Record<string, unknown> | null;
  snapshot: Record<string, unknown> | null;
  score: Record<string, unknown> | null;
}> {
  const signal = await db
    .prepare("SELECT * FROM signal WHERE signal_id = ?")
    .bind(signalId)
    .first<Record<string, unknown>>();
  if (!signal) return { signal: null, snapshot: null, score: null };
  const snapshotId = String(signal.snapshot_id);
  const snapshot = await db
    .prepare("SELECT * FROM feature_snapshot WHERE snapshot_id = ?")
    .bind(snapshotId)
    .first<Record<string, unknown>>();
  const score = await db
    .prepare(
      "SELECT * FROM score_evaluation WHERE snapshot_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(snapshotId)
    .first<Record<string, unknown>>();
  return { signal, snapshot, score };
}
