import { createHardeningService } from "../services/hardening-service";

/**
 * v0.9.0 维护 Cron（每小时第 7 分钟，与现有表达式不重合）：
 * 回收过期租约并记录资源采样；失败时安全降级，不抛出到 Cron 处理器。
 * 数据清理不自动执行破坏性删除，仅通过运维/测试调用 inspectCleanup / runCleanup。
 */
export async function runHardeningMaintenance(db: D1Database, now = Date.now): Promise<void> {
  const start = now();
  try {
    const service = createHardeningService({ db, now });
    const reaped = await service.reapExpiredLeases();
    await service.recordResourceSample({
      scope: "cron",
      taskKey: "hardening.maintenance",
      durationMs: Math.max(0, Math.round(now() - start)),
      d1WriteRows: reaped + 1,
    });
  } catch {
    // 状态表不可用时保持静默降级；/health 会据此报告 degraded 与 STATE_UNAVAILABLE。
  }
}
