import type { TaskCategory } from "../hardening/safety-pause";
import { runHealthProbe } from "../scheduler/cron";
import { runDiscovery } from "../scheduler/discovery-cron";
import { runHardeningMaintenance } from "../scheduler/hardening-cron";
import { runMarketCollection } from "../scheduler/market-cron";
import { runRiskEvaluation } from "../scheduler/risk-cron";
import { runSignalShadow } from "../scheduler/signal-cron";
import { createHardeningService, SafetyPauseError } from "../services/hardening-service";
import { createPaperTradingService } from "../services/paper-trading-service";

/** 外部调度器可触发的任务白名单。 */
export const TRIGGER_TASKS = [
  "market",
  "discovery",
  "risk",
  "signal",
  "paper",
  "health",
  "maintenance",
] as const;
export type TriggerTask = (typeof TRIGGER_TASKS)[number];

/** 任务对应的安全暂停类别；health 与 maintenance 属于基础设施，不受业务暂停拦截。 */
const TASK_CATEGORY: Record<TriggerTask, TaskCategory> = {
  market: "COLLECTION",
  discovery: "COLLECTION",
  risk: "SIGNAL",
  signal: "SIGNAL",
  paper: "TRADING",
  health: "HEALTH",
  maintenance: "BACKUP",
};

/** 租约 TTL（防止同类任务重叠执行）；正常完成后立即释放。 */
const TASK_TTL_MS: Record<TriggerTask, number> = {
  market: 15 * 60_000,
  discovery: 15 * 60_000,
  risk: 15 * 60_000,
  signal: 15 * 60_000,
  paper: 15 * 60_000,
  health: 5 * 60_000,
  maintenance: 30 * 60_000,
};

export function isTriggerTask(value: string): value is TriggerTask {
  return (TRIGGER_TASKS as readonly string[]).includes(value);
}

export function taskLeaseKey(task: TriggerTask): string {
  return `scheduler:${task}`;
}

export function taskTtlMs(task: TriggerTask): number {
  return TASK_TTL_MS[task];
}

/** 执行单个任务，复用 Cron 的安全暂停守卫；不抛出异常到调用方。 */
export async function runTriggeredTask(
  task: TriggerTask,
  db: D1Database,
  fetchImpl: typeof fetch,
  now: number,
): Promise<void> {
  const execute = async (): Promise<void> => {
    switch (task) {
      case "market":
        await runMarketCollection(db, fetchImpl, now);
        break;
      case "discovery":
        await runDiscovery(db, fetchImpl);
        break;
      case "risk":
        await runRiskEvaluation(db, fetchImpl);
        break;
      case "signal":
        await runSignalShadow(db);
        break;
      case "paper":
        await createPaperTradingService({ db, now: () => now }).runCycle();
        break;
      case "health":
        await runHealthProbe(db);
        break;
      case "maintenance":
        await runHardeningMaintenance(db, () => now);
        break;
    }
  };

  try {
    // market 的熔断与安全暂停守卫由 runMarketCollection 统一处理，
    // 使冷却到期后的 HALF_OPEN 探针可穿透由该熔断触发的暂停并完成恢复。
    if (task !== "market") {
      await createHardeningService({ db, now: () => now }).assertTaskAllowed(TASK_CATEGORY[task]);
    }
    await execute();
  } catch (err) {
    // 安全暂停是预期跳过；其他异常静默降级，由 job_runs / incident_log 记录，不向调度器返回 500。
    if (!(err instanceof SafetyPauseError)) {
      console.error(
        JSON.stringify({
          level: "error",
          component: "trigger",
          task,
          errorType: err instanceof Error ? err.constructor.name : "NonError",
        }),
      );
    }
  }
}
