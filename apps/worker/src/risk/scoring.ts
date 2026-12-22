import {
  NOT_CHECKED_ITEMS,
  worseVerdict,
  type RiskEvaluation,
  type RiskEvidence,
  type RiskInput,
  type RiskVerdict,
  type Rule,
} from "@memelab/contracts";

/**
 * 纯函数评分引擎（R004-R006 / ADR-0003）。
 * 无 I/O、可复现：相同 input + rules 必得相同结论。
 * 红线：硬性拒绝优先；缺失数据不推断 PASS；未检测项记 not_checked。
 */

function evaluateRule(
  rule: Rule,
  input: RiskInput,
): RiskEvidence & { verdict: RiskVerdict; triggered: boolean } {
  const raw = input.observations[rule.code];
  const missing = raw === undefined || raw === null;

  if (rule.kind === "presence" && rule.source === "not_available") {
    // 明确不可获取的项（如 LP 锁）：记为 NOT_CHECKED，不参与评分，不推断安全。
    return {
      code: rule.code,
      state: "NOT_CHECKED",
      observed: raw ?? null,
      source: rule.source,
      explanation: rule.description,
      verdict: "UNKNOWN",
      triggered: false,
    };
  }

  if (missing) {
    return {
      code: rule.code,
      state: "MISSING",
      observed: null,
      source: rule.source,
      explanation: `Observation missing; conservative verdict applied (${rule.description})`,
      verdict: rule.severity === "CRITICAL" ? "UNKNOWN" : "WARNING",
      triggered: false,
    };
  }

  let triggered = false;
  switch (rule.kind) {
    case "authority_active":
      triggered = raw === true;
      break;
    case "threshold_above":
      triggered = typeof raw === "number" && rule.threshold != null && raw > rule.threshold;
      break;
    case "threshold_below":
      triggered = typeof raw === "number" && rule.threshold != null && raw < rule.threshold;
      break;
    case "status_is":
      triggered = String(raw) !== rule.expected;
      break;
    case "presence":
      triggered = false;
      break;
  }

  const verdict: RiskVerdict = triggered
    ? rule.hardReject
      ? "REJECT"
      : rule.severity === "CRITICAL"
        ? "REJECT"
        : "WARNING"
    : "PASS";

  return {
    code: rule.code,
    state: "OBSERVED",
    observed: raw,
    source: rule.source,
    explanation: triggered ? rule.description : `No risk signal (${rule.description})`,
    verdict,
    triggered,
  };
}

export function scoreRisk(input: RiskInput, rules: Rule[], ruleVersion: string): RiskEvaluation {
  const scoped = rules.filter((r) => r.scope === input.scope);
  const results = scoped.map((rule) => ({ rule, ...evaluateRule(rule, input) }));

  // 硬性拒绝/CRITICAL 触发优先，覆盖一切综合分。
  const hardReject = results.some(
    (r) => r.triggered && (r.rule.hardReject || r.rule.severity === "CRITICAL"),
  );
  const hasMissing = results.some((r) => r.state === "MISSING");
  const unknownFromNotChecked = results.some((r) => r.state === "NOT_CHECKED");

  let verdict: RiskVerdict = "PASS";
  for (const r of results) verdict = worseVerdict(verdict, r.verdict);
  if (hardReject) verdict = "REJECT";
  // 缺失数据不得判 PASS：至少 WARNING；存在不可获取项且无其他信号 -> UNKNOWN。
  if (hasMissing && verdict === "PASS") verdict = "WARNING";
  if (unknownFromNotChecked && verdict === "PASS") verdict = "UNKNOWN";

  const score = results.reduce((sum, r) => sum + (r.triggered ? r.rule.points : 0), 0);

  const evidence: RiskEvidence[] = results.map((r) => ({
    code: r.code,
    state: r.state,
    observed: r.observed,
    source: r.source,
    explanation: r.explanation,
  }));

  const notChecked = results
    .filter((r) => r.state === "NOT_CHECKED")
    .map((r) => r.code)
    .concat(NOT_CHECKED_ITEMS.filter((item) => !results.some((r) => r.code === item)));

  return {
    tokenId: input.tokenId,
    scope: input.scope,
    verdict,
    score,
    ruleVersion,
    evidence,
    notChecked,
    evaluatedAt: input.observedAt,
  };
}
