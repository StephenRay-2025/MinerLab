import {
  DEFAULT_PORTFOLIO_RISK_LIMITS,
  type CorrelationGroup,
  type KillSwitchState,
  type PortfolioRiskConfig,
} from "@memelab/contracts";

/** G3 组合风控仓储层：D1 单表读写与原子更新语句构造。 */

const str = (v: unknown): string => String(v ?? "");
const num = (v: unknown): number => Number(v ?? 0);
const nullableStr = (v: unknown): string | null => (v == null ? null : String(v));
const nullableNum = (v: unknown): number | null => (v == null ? null : Number(v));

export async function getKillSwitch(db: D1Database): Promise<KillSwitchState> {
  const row = await db
    .prepare("SELECT * FROM kill_switch_state WHERE id = 'global'")
    .first<Record<string, unknown>>();
  if (!row) {
    return {
      active: false,
      reason: null,
      activatedBy: null,
      activatedAt: null,
      releasedBy: null,
      releasedAt: null,
      updatedAt: 0,
    };
  }
  return {
    active: num(row.active) === 1,
    reason: nullableStr(row.reason),
    activatedBy: nullableStr(row.activated_by),
    activatedAt: nullableNum(row.activated_at),
    releasedBy: nullableStr(row.released_by),
    releasedAt: nullableNum(row.released_at),
    updatedAt: num(row.updated_at),
  };
}

export function upsertKillSwitchStmt(db: D1Database, state: KillSwitchState) {
  return db
    .prepare(
      `INSERT INTO kill_switch_state
       (id, active, reason, activated_by, activated_at, released_by, released_at, updated_at)
       VALUES ('global', ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         active = excluded.active, reason = excluded.reason,
         activated_by = excluded.activated_by, activated_at = excluded.activated_at,
         released_by = excluded.released_by, released_at = excluded.released_at,
         updated_at = excluded.updated_at`,
    )
    .bind(
      state.active ? 1 : 0,
      state.reason,
      state.activatedBy,
      state.activatedAt,
      state.releasedBy,
      state.releasedAt,
      state.updatedAt,
    );
}

export async function getRiskConfig(db: D1Database): Promise<PortfolioRiskConfig> {
  const row = await db
    .prepare("SELECT * FROM portfolio_risk_config WHERE id = 'global'")
    .first<Record<string, unknown>>();
  if (!row) {
    return {
      version: 1,
      limits: DEFAULT_PORTFOLIO_RISK_LIMITS,
      evidence: "DEFAULT_ADR_0013",
      updatedAt: 0,
    };
  }
  return {
    version: num(row.version),
    limits: JSON.parse(str(row.limits_json)) as PortfolioRiskConfig["limits"],
    evidence: str(row.evidence),
    updatedAt: num(row.updated_at),
  };
}

export function upsertRiskConfigStmt(db: D1Database, config: PortfolioRiskConfig) {
  return db
    .prepare(
      `INSERT INTO portfolio_risk_config (id, version, limits_json, evidence, updated_at)
       VALUES ('global', ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         version = excluded.version, limits_json = excluded.limits_json,
         evidence = excluded.evidence, updated_at = excluded.updated_at`,
    )
    .bind(config.version, JSON.stringify(config.limits), config.evidence, config.updatedAt);
}

export interface DailyRiskStat {
  accountId: string;
  dayKey: string;
  notional: number;
  realizedPnl: number;
}

export async function getDailyStat(
  db: D1Database,
  accountId: string,
  dayKey: string,
): Promise<DailyRiskStat> {
  const row = await db
    .prepare("SELECT * FROM risk_daily_stat WHERE account_id = ? AND day_key = ?")
    .bind(accountId, dayKey)
    .first<Record<string, unknown>>();
  return {
    accountId,
    dayKey,
    notional: row ? num(row.notional) : 0,
    realizedPnl: row ? num(row.realized_pnl) : 0,
  };
}

/** 在交易主事务内增量更新当日统计（幂等随事务回滚）。 */
export function upsertDailyStatStmt(
  db: D1Database,
  accountId: string,
  dayKey: string,
  notionalDelta: number,
  realizedDelta: number,
  now: number,
) {
  return db
    .prepare(
      `INSERT INTO risk_daily_stat (account_id, day_key, notional, realized_pnl, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(account_id, day_key) DO UPDATE SET
         notional = notional + excluded.notional,
         realized_pnl = realized_pnl + excluded.realized_pnl,
         updated_at = excluded.updated_at`,
    )
    .bind(accountId, dayKey, notionalDelta, realizedDelta, now);
}

export async function listDailyStats(db: D1Database, dayKey?: string): Promise<DailyRiskStat[]> {
  const rows = dayKey
    ? await db
        .prepare("SELECT * FROM risk_daily_stat WHERE day_key = ? ORDER BY account_id")
        .bind(dayKey)
        .all<Record<string, unknown>>()
    : await db
        .prepare("SELECT * FROM risk_daily_stat ORDER BY day_key DESC")
        .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    accountId: str(r.account_id),
    dayKey: str(r.day_key),
    notional: num(r.notional),
    realizedPnl: num(r.realized_pnl),
  }));
}

/** 显式相关性组映射（tokenId -> groupId）；空表表示不启用相关性约束。 */
export async function listCorrelationGroups(db: D1Database): Promise<Record<string, string>> {
  const rows = await db
    .prepare(
      "SELECT token_id, group_id FROM portfolio_correlation_group ORDER BY group_id, token_id",
    )
    .all<Record<string, unknown>>();
  const map: Record<string, string> = {};
  for (const r of rows.results ?? []) map[str(r.token_id)] = str(r.group_id);
  return map;
}

export async function listCorrelationGroupRecords(db: D1Database): Promise<CorrelationGroup[]> {
  const rows = await db
    .prepare("SELECT * FROM portfolio_correlation_group ORDER BY group_id, token_id")
    .all<Record<string, unknown>>();
  return (rows.results ?? []).map((r) => ({
    tokenId: str(r.token_id),
    groupId: str(r.group_id),
    evidence: str(r.evidence),
    updatedAt: num(r.updated_at),
  }));
}

/** 全量替换相关性组映射的原子语句集合（DELETE + INSERT）。 */
export function replaceCorrelationGroupStmts(
  db: D1Database,
  groups: ReadonlyArray<{ tokenId: string; groupId: string }>,
  evidence: string,
  now: number,
) {
  const stmts = [db.prepare("DELETE FROM portfolio_correlation_group")];
  for (const g of groups) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO portfolio_correlation_group (token_id, group_id, evidence, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(g.tokenId, g.groupId, evidence, now),
    );
  }
  return stmts;
}

export interface AccountWithPositions {
  accountId: string;
  cash: number;
  lockedCash: number;
  realizedPnl: number;
  positions: Array<{ tokenId: string; amount: number; avgPrice: number; value: number }>;
}

export async function listAccountsWithPositions(db: D1Database): Promise<AccountWithPositions[]> {
  const [accounts, positions] = await Promise.all([
    db.prepare("SELECT * FROM sim_account ORDER BY account_id").all<Record<string, unknown>>(),
    db
      .prepare("SELECT * FROM position ORDER BY account_id, token_id")
      .all<Record<string, unknown>>(),
  ]);
  const byAccount = new Map<string, AccountWithPositions["positions"]>();
  for (const r of positions.results ?? []) {
    const accountId = str(r.account_id);
    const amount = num(r.amount);
    const avgPrice = num(r.avg_price);
    const list = byAccount.get(accountId) ?? [];
    list.push({ tokenId: str(r.token_id), amount, avgPrice, value: amount * avgPrice });
    byAccount.set(accountId, list);
  }
  return (accounts.results ?? []).map((r) => {
    const accountId = str(r.account_id);
    return {
      accountId,
      cash: num(r.cash),
      lockedCash: num(r.locked_cash),
      realizedPnl: num(r.realized_pnl),
      positions: byAccount.get(accountId) ?? [],
    };
  });
}
