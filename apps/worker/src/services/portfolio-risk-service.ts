import {
  type AuditAction,
  type AuditLog,
  type KillSwitchCommand,
  type KillSwitchState,
  type PortfolioRiskConfig,
  type PortfolioRiskDecision,
  type PortfolioRiskLimits,
  type PortfolioRiskStatus,
} from "@memelab/contracts";
import { evaluatePortfolioRisk, dayKeyOf } from "../risk/portfolio-risk";
import {
  getDailyStat,
  getKillSwitch,
  getRiskConfig,
  listAccountsWithPositions,
  listCorrelationGroupRecords,
  listCorrelationGroups,
  listDailyStats,
  replaceCorrelationGroupStmts,
  upsertDailyStatStmt,
  upsertKillSwitchStmt,
  upsertRiskConfigStmt,
} from "../repositories/portfolio-risk";
import { auditStmt, getLedger, getPosition } from "../repositories/trading";
import { getSourceHealthSummary } from "../repositories/market-data";

export interface PortfolioRiskServiceOptions {
  db: D1Database;
  now: () => number;
  limits?: PortfolioRiskLimits;
  /** 显式相关性组映射（tokenId -> groupId）；未提供时不臆造相关性。 */
  correlationGroups?: Readonly<Record<string, string>>;
}

export interface PreTradeCheckInput {
  accountId: string;
  side: "BUY" | "SELL";
  tokenId: string;
  price: number;
  amount: number;
}

const newId = () => crypto.randomUUID();

function makeAudit(
  action: AuditAction,
  entityType: string,
  entityId: string,
  detail: string,
  now: number,
): AuditLog {
  return {
    id: newId(),
    action,
    entityType,
    entityId,
    detail: detail.slice(0, 500),
    createdAt: now,
  };
}

function makeIncidentStmt(db: D1Database, kind: "PAUSE" | "RESUME", message: string, now: number) {
  return db
    .prepare(
      `INSERT INTO incident_log (id, kind, severity, source, message, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      newId(),
      kind,
      kind === "PAUSE" ? "error" : "info",
      "kill-switch",
      message.slice(0, 200),
      null,
      now,
    );
}

/**
 * G3 组合风控服务（服务层不依赖请求/响应类型）：
 * 交易前限额判定、Kill Switch 一键冻结/恢复、限额版本记录与账户对账状态。
 */
export function createPortfolioRiskService(options: PortfolioRiskServiceOptions) {
  const { db, now, correlationGroups } = options;
  const nowMs = () => now();

  async function resolvedConfig(): Promise<PortfolioRiskConfig> {
    const config = await getRiskConfig(db);
    return options.limits ? { ...config, limits: options.limits } : config;
  }

  async function killSwitch(): Promise<KillSwitchState> {
    return getKillSwitch(db);
  }

  async function resolvedCorrelationGroups(): Promise<Readonly<Record<string, string>>> {
    return correlationGroups ?? (await listCorrelationGroups(db));
  }

  /** 交易前组合风控读取与纯函数判定；账户不存在时仍拒绝，不放行。 */
  async function preTradeCheck(input: PreTradeCheckInput): Promise<PortfolioRiskDecision> {
    const ts = nowMs();
    const [config, kill, accounts, groups, chain] = await Promise.all([
      resolvedConfig(),
      killSwitch(),
      listAccountsWithPositions(db),
      resolvedCorrelationGroups(),
      getSourceHealthSummary(db),
    ]);
    const target = accounts.find((a) => a.accountId === input.accountId);
    const exposure = target?.positions.reduce((s, p) => s + p.value, 0) ?? 0;
    const equity = (target?.cash ?? 0) + (target?.lockedCash ?? 0) + exposure;
    const tokenExposure = target?.positions.find((p) => p.tokenId === input.tokenId)?.value ?? 0;
    const group = groups[input.tokenId] ?? null;
    const groupExposure =
      group == null
        ? 0
        : (target?.positions
            .filter((p) => groups[p.tokenId] === group)
            .reduce((s, p) => s + p.value, 0) ?? 0);
    const positionCount = target?.positions.filter((p) => p.amount > 1e-9).length ?? 0;
    const daily = await getDailyStat(db, input.accountId, dayKeyOf(ts));

    return evaluatePortfolioRisk({
      side: input.side,
      tokenId: input.tokenId,
      price: input.price,
      amount: input.amount,
      equity,
      currentExposure: exposure,
      tokenExposure,
      groupExposure,
      correlationGroup: group,
      positionCount,
      dailyNotional: daily.notional,
      dailyRealizedPnl: daily.realizedPnl,
      // 未配置任何监控源时不视为数据链断裂；已配置源全部不可用时闸门关闭。
      dataChainHealthy: chain.configured === 0 ? true : chain.healthy > 0,
      killSwitchActive: kill.active,
      limits: config.limits,
    });
  }

  /** 一键停机：单事务写 kill_switch_state + PAUSE 事件 + 审计，联动安全暂停守卫。 */
  async function activateKillSwitch(reason: string, actor: string): Promise<KillSwitchState> {
    const ts = nowMs();
    const current = await getKillSwitch(db);
    const state: KillSwitchState = {
      active: true,
      reason: reason.slice(0, 120),
      activatedBy: actor.slice(0, 80),
      activatedAt: current.activatedAt ?? ts,
      releasedBy: null,
      releasedAt: null,
      updatedAt: ts,
    };
    await db.batch([
      upsertKillSwitchStmt(db, state),
      makeIncidentStmt(db, "PAUSE", `KILL_SWITCH:${state.reason}`, ts),
      auditStmt(
        db,
        makeAudit("KILL_SWITCH_ACTIVATE", "kill_switch", "global", `${actor}: ${reason}`, ts),
      ),
    ]);
    return state;
  }

  /** 解除停机：单事务写状态 + RESUME 事件 + 审计；不影响其他暂停原因。 */
  async function releaseKillSwitch(actor: string): Promise<KillSwitchState> {
    const ts = nowMs();
    const current = await getKillSwitch(db);
    const state: KillSwitchState = {
      ...current,
      active: false,
      reason: null,
      releasedBy: actor.slice(0, 80),
      releasedAt: ts,
      updatedAt: ts,
    };
    await db.batch([
      upsertKillSwitchStmt(db, state),
      makeIncidentStmt(db, "RESUME", "KILL_SWITCH_RELEASED", ts),
      auditStmt(db, makeAudit("KILL_SWITCH_RELEASE", "kill_switch", "global", actor, ts)),
    ]);
    return state;
  }

  async function applyKillSwitch(command: KillSwitchCommand): Promise<KillSwitchState> {
    if (command.action === "ACTIVATE") {
      return activateKillSwitch(command.reason ?? "MANUAL_HALT", command.actor);
    }
    return releaseKillSwitch(command.actor);
  }

  /** 限额变更必须带证据与递增版本（CHARTER §2 第 6 条）。 */
  async function updateLimits(
    limits: PortfolioRiskLimits,
    evidence: string,
    actor: string,
  ): Promise<PortfolioRiskConfig> {
    if (evidence.trim().length < 4) {
      throw new Error("RISK_LIMITS_EVIDENCE_REQUIRED");
    }
    const current = await getRiskConfig(db);
    const config: PortfolioRiskConfig = {
      version: current.version + 1,
      limits,
      evidence: evidence.trim().slice(0, 500),
      updatedAt: nowMs(),
    };
    await db.batch([
      upsertRiskConfigStmt(db, config),
      auditStmt(
        db,
        makeAudit(
          "RISK_LIMITS_UPDATE",
          "portfolio_risk_config",
          "global",
          `${actor}: v${config.version}`,
          config.updatedAt,
        ),
      ),
    ]);
    return config;
  }

  /** 全量替换显式相关性组映射，必须附证据与操作者。 */
  async function updateCorrelationGroups(
    groups: ReadonlyArray<{ tokenId: string; groupId: string }>,
    evidence: string,
    actor: string,
  ): Promise<PortfolioRiskStatus["correlationGroups"]> {
    if (evidence.trim().length < 4) throw new Error("CORRELATION_EVIDENCE_REQUIRED");
    const ts = nowMs();
    const clean = evidence.trim().slice(0, 500);
    await db.batch([
      ...replaceCorrelationGroupStmts(db, groups, clean, ts),
      auditStmt(
        db,
        makeAudit(
          "RISK_LIMITS_UPDATE",
          "portfolio_correlation_group",
          "global",
          `${actor}: ${groups.length} groups, ${clean}`,
          ts,
        ),
      ),
    ]);
    return listCorrelationGroupRecords(db);
  }

  /** 状态与对账汇总（只读）。 */
  async function getStatus(): Promise<PortfolioRiskStatus> {
    const ts = nowMs();
    const [kill, config, accounts, daily, groups] = await Promise.all([
      killSwitch(),
      resolvedConfig(),
      listAccountsWithPositions(db),
      listDailyStats(db),
      listCorrelationGroupRecords(db),
    ]);
    const totalExposure = accounts.reduce(
      (sum, a) => sum + a.positions.reduce((s, p) => s + p.value, 0),
      0,
    );
    const totalCash = accounts.reduce((sum, a) => sum + a.cash + a.lockedCash, 0);
    const discrepancies: PortfolioRiskStatus["reconciliation"]["discrepancies"] = [];
    for (const a of accounts) {
      const ledgerSum = (await getLedger(db, a.accountId)).reduce((s, e) => s + e.amount, 0);
      const discrepancy = a.cash - ledgerSum;
      if (Math.abs(discrepancy) >= 1e-6) {
        discrepancies.push({ accountId: a.accountId, cash: a.cash, ledgerSum, discrepancy });
      }
    }
    return {
      status: kill.active ? "halted" : "ok",
      checkedAt: ts,
      simOnly: true,
      killSwitch: kill,
      config,
      exposure: {
        accountCount: accounts.length,
        totalExposure,
        leverageRatio: totalCash > 0 ? totalExposure / totalCash : 0,
        positions: accounts.flatMap((a) =>
          a.positions.map((p) => ({ accountId: a.accountId, ...p })),
        ),
      },
      dailyStats: daily,
      reconciliation: { consistent: discrepancies.length === 0, discrepancies },
      correlationGroups: groups,
    };
  }

  return {
    preTradeCheck,
    activateKillSwitch,
    releaseKillSwitch,
    applyKillSwitch,
    updateLimits,
    updateCorrelationGroups,
    getStatus,
    killSwitch,
    getConfig: resolvedConfig,
    getPosition: (accountId: string, tokenId: string) => getPosition(db, accountId, tokenId),
    upsertDailyStatStmt: (
      accountId: string,
      dayKey: string,
      notionalDelta: number,
      realizedDelta: number,
      ts: number,
    ) => upsertDailyStatStmt(db, accountId, dayKey, notionalDelta, realizedDelta, ts),
  };
}
