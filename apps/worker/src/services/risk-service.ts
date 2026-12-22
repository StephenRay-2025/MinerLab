import type { RiskEvaluation, RiskInput, RiskVerdict } from "@memelab/contracts";
import type { FetchLike } from "../providers";
import { DEFAULT_RULES, DEFAULT_RULE_SET, DEFAULT_RULE_VERSION } from "../risk/default-rules";
import { collectCexRisk, type CexRiskContext } from "../risk/cex-collector";
import { collectSolanaRisk, type SolanaRiskContext } from "../risk/solana-collector";
import { scoreRisk } from "../risk/scoring";
import {
  getActiveRuleSet,
  getRules,
  recordNotChecked,
  saveEvaluation,
  saveRuleSet,
} from "../repositories/risk";

export interface RiskServiceOptions {
  db: D1Database;
  fetch: FetchLike;
  now: () => number;
}

export interface RiskTarget {
  scope: "solana" | "cex";
  mint?: string;
  base?: string;
  quote?: string;
  liquidityUsd?: number | null;
}

/** 确保默认规则集已加载（幂等）；若已有更新的生效版本则不覆盖。 */
export async function ensureDefaultRules(db: D1Database, now: number): Promise<void> {
  const active = await getActiveRuleSet(db, now);
  if (active) return;
  await saveRuleSet(db, { ...DEFAULT_RULE_SET, effectiveAt: now }, DEFAULT_RULES);
}

/** 采集单个目标的风险输入。 */
export async function collectRiskInput(
  target: RiskTarget,
  options: RiskServiceOptions,
): Promise<RiskInput> {
  const now = options.now();
  if (target.scope === "solana") {
    if (!target.mint) throw new Error("Solana risk target requires mint");
    const ctx: SolanaRiskContext = {
      mint: target.mint,
      liquidityUsd: target.liquidityUsd ?? null,
      observedAt: now,
    };
    return collectSolanaRisk(options.fetch, ctx);
  }
  if (!target.base || !target.quote) throw new Error("CEX risk target requires base and quote");
  const ctx: CexRiskContext = { base: target.base, quote: target.quote, observedAt: now };
  return collectCexRisk(options.fetch, ctx);
}

/** 编排：加载规则集 -> 采集 -> 纯函数评分 -> 落库（评估+证据+not_checked）。 */
export async function evaluateRisk(
  target: RiskTarget,
  options: RiskServiceOptions,
): Promise<RiskEvaluation> {
  const { db, now } = options;
  await ensureDefaultRules(db, now());
  const ruleSet = await getActiveRuleSet(db, now());
  const version = ruleSet?.version ?? DEFAULT_RULE_VERSION;
  const rules = ruleSet ? await getRules(db, version) : DEFAULT_RULES;

  const input = await collectRiskInput(target, options);
  const evaluation = scoreRisk(input, rules, version);

  await saveEvaluation(db, evaluation);
  await recordNotChecked(db, evaluation.tokenId, evaluation.notChecked, version, now());
  return evaluation;
}

/** 批量评估；单目标失败隔离，不抛出。 */
export async function evaluateRisks(
  targets: RiskTarget[],
  options: RiskServiceOptions,
): Promise<Array<{ target: RiskTarget; evaluation: RiskEvaluation | null; error: string | null }>> {
  const results: Array<{
    target: RiskTarget;
    evaluation: RiskEvaluation | null;
    error: string | null;
  }> = [];
  for (const target of targets) {
    try {
      const evaluation = await evaluateRisk(target, options);
      results.push({ target, evaluation, error: null });
    } catch (err) {
      results.push({
        target,
        evaluation: null,
        error: err instanceof Error ? err.constructor.name : "NonError",
      });
    }
  }
  return results;
}

/** 供后续版本/API 使用的结论汇总。 */
export function verdictSummary(evaluations: RiskEvaluation[]): Record<RiskVerdict, number> {
  const summary: Record<RiskVerdict, number> = { PASS: 0, WARNING: 0, REJECT: 0, UNKNOWN: 0 };
  for (const e of evaluations) summary[e.verdict] += 1;
  return summary;
}
