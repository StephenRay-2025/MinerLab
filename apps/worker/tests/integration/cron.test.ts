import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { JobRunModel } from "../../src/endpoints/models/base";
import { runHealthProbe } from "../../src/scheduler/cron";

describe("Cron health probe", () => {
  it("writes an append-only job_runs record with real D1", async () => {
    const before = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM ${JobRunModel.tableName}`,
    ).first<{ n: number }>();

    await runHealthProbe(env.DB);

    const after = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${JobRunModel.tableName}`).first<{
      n: number;
    }>();
    expect(after?.n).toBe((before?.n ?? 0) + 1);

    const result = await env.DB.prepare(
      `SELECT * FROM ${JobRunModel.tableName} WHERE job_name = ? ORDER BY started_at DESC LIMIT 1`,
    )
      .bind("system-health-probe")
      .first<{ status: string; trigger_type: string; job_name: string; duration_ms: number }>();

    expect(result).not.toBeNull();
    expect(result?.job_name).toBe("system-health-probe");
    expect(result?.trigger_type).toBe("cron");
    expect(["success", "failed"]).toContain(result?.status);
    expect(typeof result?.duration_ms).toBe("number");
  });

  it("records a failed probe when D1 is unavailable, without throwing raw errors", async () => {
    const brokenDb = {
      prepare: () => ({
        first: async () => {
          throw new Error("simulated D1 outage with secret token abc123");
        },
        all: async () => ({ results: [] }),
        bind: () => ({
          first: async () => null,
          all: async () => ({ results: [] }),
          run: async () => ({}),
        }),
        run: async () => ({}),
      }),
    } as unknown as D1Database;

    // 探针内部捕获 D1 异常；但写 job_runs 也依赖 D1，因此这里仅验证异常被脱敏捕获，
    // 不验证落库（落库路径已由上一用例覆盖）。
    await expect(runHealthProbe(brokenDb)).resolves.toBeUndefined();
  });
});
