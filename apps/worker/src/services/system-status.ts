import { isProduction } from "../env";
import type { JobRun } from "../repositories/job-runs";
import { getLatestJobRun } from "../repositories/job-runs";

const HEALTH_JOB = "system-health-probe";

export type HealthState = "healthy" | "degraded" | "down";

export interface SystemStatusData {
  environment: string;
  version: string;
  database: { status: HealthState; checkedAt: number };
  cron: { lastRun: JobRun | null };
  access: { managementProtected: boolean; docsProtectedInProduction: boolean };
}

/**
 * 业务层：聚合真实系统状态，不依赖任何 HTTP 类型。
 * D1 不可用时返回受控的 degraded 状态，由端点映射为响应，不抛裸异常。
 */
export async function getSystemStatus(
  db: D1Database,
  env: Env,
  now = Date.now(),
): Promise<SystemStatusData> {
  let databaseStatus: HealthState = "healthy";
  let lastRun: JobRun | null = null;

  try {
    await db.prepare("SELECT 1 AS ok").first();
  } catch {
    databaseStatus = "down";
  }

  if (databaseStatus === "healthy") {
    try {
      lastRun = await getLatestJobRun(db, HEALTH_JOB);
    } catch {
      databaseStatus = "degraded";
    }
  }

  return {
    environment: env.ENVIRONMENT,
    version: env.APP_VERSION,
    database: { status: databaseStatus, checkedAt: now },
    cron: { lastRun },
    access: {
      managementProtected: isProduction(env)
        ? env.ACCESS_ENABLED === "true"
        : env.DEV_AUTH_BYPASS !== "true",
      docsProtectedInProduction: env.DOCS_PROTECTED_IN_PROD === "true",
    },
  };
}

export function getSystemInfo(env: Env) {
  return {
    name: "MemeLab",
    version: env.APP_VERSION,
    environment: env.ENVIRONMENT,
    build: { target: "cloudflare-workers", apiVersion: "v1" },
  };
}
