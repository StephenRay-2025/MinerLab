import type { RiskEvaluation, RiskEvidence, Rule, RuleSet } from "@memelab/contracts";

/** risk 仓储层：规则集加载、评估与证据落库、未检测项记录。 */

export async function getActiveRuleSet(db: D1Database, now: number): Promise<RuleSet | null> {
  const row = await db
    .prepare(
      "SELECT version, effective_at, rule_codes FROM rule_set WHERE effective_at <= ? ORDER BY effective_at DESC, version DESC LIMIT 1",
    )
    .bind(now)
    .first<{ version: string; effective_at: number; rule_codes: string }>();
  if (!row) return null;
  return {
    version: row.version,
    effectiveAt: Number(row.effective_at),
    ruleCodes: JSON.parse(row.rule_codes) as string[],
  };
}

export async function getRules(db: D1Database, version: string): Promise<Rule[]> {
  const rows = await db
    .prepare("SELECT * FROM rule WHERE version = ? AND enabled = 1 ORDER BY code")
    .bind(version)
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    code: String(r.code),
    version: String(r.version),
    scope: r.scope as Rule["scope"],
    kind: r.kind as Rule["kind"],
    severity: r.severity as Rule["severity"],
    points: Number(r.points),
    threshold: r.threshold == null ? null : Number(r.threshold),
    expected: r.expected == null ? null : String(r.expected),
    source: String(r.source),
    enabled: Number(r.enabled) === 1,
    hardReject: Number(r.hard_reject) === 1,
    description: String(r.description),
  }));
}

/** 保存规则集及其规则（覆盖式写入，通过版本隔离，不改写已应用迁移）。 */
export async function saveRuleSet(db: D1Database, ruleSet: RuleSet, rules: Rule[]): Promise<void> {
  const statements = [
    db
      .prepare(
        `INSERT INTO rule_set (version, effective_at, rule_codes, description) VALUES (?, ?, ?, ?)
         ON CONFLICT(version) DO UPDATE SET effective_at = excluded.effective_at,
           rule_codes = excluded.rule_codes`,
      )
      .bind(
        ruleSet.version,
        ruleSet.effectiveAt,
        JSON.stringify(ruleSet.ruleCodes),
        `${ruleSet.version} rule set`,
      ),
    ...rules.map((rule) =>
      db
        .prepare(
          `INSERT INTO rule
           (code, version, scope, kind, severity, points, threshold, expected, source, enabled, hard_reject, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(code, version) DO UPDATE SET kind = excluded.kind, severity = excluded.severity,
             points = excluded.points, threshold = excluded.threshold, expected = excluded.expected,
             source = excluded.source, enabled = excluded.enabled, hard_reject = excluded.hard_reject,
             description = excluded.description`,
        )
        .bind(
          rule.code,
          rule.version,
          rule.scope,
          rule.kind,
          rule.severity,
          rule.points,
          rule.threshold,
          rule.expected,
          rule.source,
          rule.enabled ? 1 : 0,
          rule.hardReject ? 1 : 0,
          rule.description,
        ),
    ),
  ];
  await db.batch(statements);
}

export async function saveEvaluation(db: D1Database, evaluation: RiskEvaluation): Promise<void> {
  const evaluationId = crypto.randomUUID();
  const statements = [
    db
      .prepare(
        `INSERT INTO risk_evaluation
         (id, token_id, scope, verdict, score, rule_version, not_checked, observed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        evaluationId,
        evaluation.tokenId,
        evaluation.scope,
        evaluation.verdict,
        evaluation.score,
        evaluation.ruleVersion,
        JSON.stringify(evaluation.notChecked),
        evaluation.evaluatedAt,
        evaluation.evaluatedAt,
      ),
    ...evaluation.evidence.map((evidence) =>
      db
        .prepare(
          `INSERT INTO risk_evidence
           (id, evaluation_id, code, state, observed, source, explanation, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          evaluationId,
          evidence.code,
          evidence.state,
          evidence.observed == null ? null : JSON.stringify(evidence.observed),
          evidence.source,
          evidence.explanation,
          evaluation.evaluatedAt,
        ),
    ),
  ];
  await db.batch(statements);
}

export async function getEvaluationTrace(
  db: D1Database,
  evaluationId: string,
): Promise<{ evaluation: Record<string, unknown> | null; evidence: RiskEvidence[] }> {
  const evaluation = await db
    .prepare("SELECT * FROM risk_evaluation WHERE id = ?")
    .bind(evaluationId)
    .first<Record<string, unknown>>();
  const rows = await db
    .prepare(
      "SELECT code, state, observed, source, explanation FROM risk_evidence WHERE evaluation_id = ?",
    )
    .bind(evaluationId)
    .all<Record<string, unknown>>();
  const evidence: RiskEvidence[] = (rows.results ?? []).map((row) => ({
    code: String(row.code),
    state: row.state as RiskEvidence["state"],
    observed:
      row.observed == null ? null : (JSON.parse(String(row.observed)) as RiskEvidence["observed"]),
    source: String(row.source),
    explanation: String(row.explanation),
  }));
  return { evaluation, evidence };
}

export async function recordNotChecked(
  db: D1Database,
  tokenId: string,
  items: readonly string[],
  ruleVersion: string,
  now: number,
): Promise<void> {
  const statements = items.map((item) =>
    db
      .prepare(
        `INSERT INTO not_checked (token_id, item, reason, rule_version, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(token_id, item) DO UPDATE SET reason = excluded.reason,
           rule_version = excluded.rule_version, created_at = excluded.created_at`,
      )
      .bind(tokenId, item, "Not detected by available data sources", ruleVersion, now),
  );
  if (statements.length > 0) await db.batch(statements);
}
