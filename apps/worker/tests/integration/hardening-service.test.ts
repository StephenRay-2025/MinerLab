import { healthReportSchema } from "@memelab/contracts";
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  SafetyPauseError,
  createHardeningService,
  type HardeningService,
} from "../../src/services/hardening-service";

const DAY = 86_400_000;
let clock = 1_000_000;

function service(): HardeningService {
  return createHardeningService({ db: env.DB, now: () => clock });
}

async function reset(): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM task_lease"),
    env.DB.prepare("DELETE FROM circuit_breaker_state"),
    env.DB.prepare("DELETE FROM rate_limit_counter"),
    env.DB.prepare("DELETE FROM incident_log"),
    env.DB.prepare("DELETE FROM resource_usage_sample"),
    env.DB.prepare("DELETE FROM discovery_cursor WHERE source LIKE 'hardening-%'"),
    env.DB.prepare("DELETE FROM provider_call_log WHERE id LIKE 'hardening-%'"),
    env.DB.prepare("DELETE FROM job_runs WHERE id LIKE 'hardening-%'"),
  ]);
}

async function count(table: string): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return Number(row?.n ?? 0);
}

describe("hardening service (real D1)", () => {
  beforeEach(async () => {
    clock = 1_000_000;
    await reset();
  });

  it("enforces lease mutual exclusion, renewal, takeover and release", async () => {
    const svc = service();
    const first = await svc.acquireLease({
      resourceKey: "cron:discovery",
      ownerId: "worker-a",
      idempotencyKey: "run-1",
      ttlMs: 1000,
    });
    expect(first.reason).toBe("GRANTED");

    const raced = await svc.acquireLease({
      resourceKey: "cron:discovery",
      ownerId: "worker-b",
      idempotencyKey: "run-2",
      ttlMs: 1000,
    });
    expect(raced).toMatchObject({ granted: false, reason: "HELD" });

    const duplicate = await svc.acquireLease({
      resourceKey: "cron:discovery",
      ownerId: "worker-a",
      idempotencyKey: "run-1",
      ttlMs: 1000,
    });
    expect(duplicate.reason).toBe("DUPLICATE");

    clock += 100;
    const renewed = await svc.renewLease({
      resourceKey: "cron:discovery",
      ownerId: "worker-a",
      idempotencyKey: "run-1",
      ttlMs: 2000,
    });
    expect(renewed?.expiresAt).toBe(clock + 2000);
    expect(renewed?.version).toBe(2);

    clock += 2001;
    const takeover = await svc.acquireLease({
      resourceKey: "cron:discovery",
      ownerId: "worker-b",
      idempotencyKey: "run-2",
      ttlMs: 1000,
    });
    expect(takeover.reason).toBe("TAKEOVER");
    expect(await svc.reapExpiredLeases()).toBe(0);

    const released = await svc.releaseLease({
      resourceKey: "cron:discovery",
      ownerId: "worker-b",
      idempotencyKey: "run-2",
    });
    expect(released?.status).toBe("RELEASED");
    const row = await env.DB.prepare("SELECT status FROM task_lease").first<{ status: string }>();
    expect(row?.status).toBe("RELEASED");
  });

  it("pauses tasks on circuit failure and recovers to CLOSED", async () => {
    const svc = service();
    for (let i = 0; i < 3; i += 1)
      await svc.recordCircuitFailure("provider:binance", "UPSTREAM_5XX");

    const state = await env.DB.prepare(
      "SELECT state, failure_count FROM circuit_breaker_state WHERE breaker_key = 'provider:binance'",
    ).first<{ state: string; failure_count: number }>();
    expect(state).toMatchObject({ state: "OPEN", failure_count: 3 });

    const pause = await svc.getSafetyPause();
    expect(pause.active).toBe(true);
    expect(pause.reason).toContain("CIRCUIT_OPEN");
    await expect(svc.assertTaskAllowed("COLLECTION")).rejects.toThrow(SafetyPauseError);
    await expect(svc.assertTaskAllowed("HEALTH")).resolves.toBeUndefined();

    clock += 60_000;
    const probe = await svc.checkCircuit("provider:binance");
    expect(probe.allowed).toBe(true);
    expect(probe.state.state).toBe("HALF_OPEN");

    await svc.recordCircuitSuccess("provider:binance");
    expect((await svc.getSafetyPause()).active).toBe(false);
    expect((await svc.checkCircuit("provider:binance")).state.state).toBe("CLOSED");
  });

  it("exports, clears and restores a snapshot with equal rows and fields", async () => {
    const svc = service();
    await svc.acquireLease({
      resourceKey: "backup:lease",
      ownerId: "worker-a",
      idempotencyKey: "backup-1",
      ttlMs: 1000,
    });
    await svc.recordCircuitFailure("backup:breaker", "E");
    await svc.setSafetyPause("BACKUP_TEST");
    await svc.recordResourceSample({
      scope: "test",
      taskKey: "backup",
      durationMs: 12,
      d1ReadRows: 3,
      now: clock,
    });

    const snapshot = await svc.exportBackup();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM task_lease"),
      env.DB.prepare("DELETE FROM circuit_breaker_state"),
      env.DB.prepare("DELETE FROM incident_log"),
      env.DB.prepare("DELETE FROM resource_usage_sample"),
    ]);
    expect(await count("task_lease")).toBe(0);

    const report = await svc.restoreBackup(snapshot);
    expect(report.verified).toBe(true);
    expect(report.restored).toBeGreaterThan(0);

    const restored = await env.DB.prepare(
      "SELECT idempotency_key, owner_id FROM task_lease",
    ).first<{
      idempotency_key: string;
      owner_id: string;
    }>();
    expect(restored).toMatchObject({ idempotency_key: "backup-1", owner_id: "worker-a" });
    expect(await count("resource_usage_sample")).toBe(1);
  });

  it("samples resource usage and extends health status without leaking secrets", async () => {
    const svc = service();
    await svc.setSafetyPause("MANUAL_TEST");
    const sample = await svc.recordResourceSample({
      scope: "cron",
      taskKey: "discovery",
      durationMs: 42,
      d1ReadRows: 7,
      d1WriteRows: 2,
      externalCalls: 1,
    });
    expect(sample.durationMs).toBe(42);

    const stored = await env.DB.prepare(
      "SELECT d1_read_rows, d1_write_rows, external_calls FROM resource_usage_sample WHERE id = ?",
    )
      .bind(sample.id)
      .first<{ d1_read_rows: number; d1_write_rows: number; external_calls: number }>();
    expect(stored).toMatchObject({ d1_read_rows: 7, d1_write_rows: 2, external_calls: 1 });

    const report = await svc.getHealthReport();
    expect(healthReportSchema.safeParse(report).success).toBe(true);
    expect(report).toMatchObject({
      status: "degraded",
      checkedAt: clock,
      leaseOrPause: { safetyPaused: true, reason: "MANUAL_TEST" },
    });
    expect(JSON.stringify(report)).not.toMatch(/sk-|Bearer|privateKey|apiSecret/i);

    const status = await svc.getStatus();
    expect(status.status).toBe("degraded");
    expect(status.recentIncidents.some((incident) => incident.kind === "PAUSE")).toBe(true);
  });

  it("dry-runs cleanup then deletes only old rows in batches", async () => {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO provider_call_log (id, source, method, symbol, cost, status, error_code, duration_ms, observed_at)
         VALUES ('hardening-old', 'binance', 'GET', 'BTC', 1, 'success', NULL, 5, ?)`,
      ).bind(clock - 10 * DAY),
      env.DB.prepare(
        `INSERT INTO provider_call_log (id, source, method, symbol, cost, status, error_code, duration_ms, observed_at)
         VALUES ('hardening-new', 'binance', 'GET', 'BTC', 1, 'success', NULL, 5, ?)`,
      ).bind(clock),
    ]);

    const svc = service();
    const planned = await svc.inspectCleanup({ retentionMs: DAY, batchLimit: 10 });
    expect(
      planned.find((item) => item.table === "provider_call_log")?.matched,
    ).toBeGreaterThanOrEqual(1);
    expect(await count("provider_call_log")).toBe(2);

    await svc.runCleanup({ retentionMs: DAY, batchLimit: 10 });
    const remaining = await env.DB.prepare(
      "SELECT id FROM provider_call_log WHERE id LIKE 'hardening-%' ORDER BY id",
    ).all<{ id: string }>();
    expect(remaining.results?.map((row) => row.id)).toEqual(["hardening-new"]);
  });

  it("keeps the cursor on failure and advances only after success", async () => {
    const svc = service();
    await expect(
      svc.runResumable({
        source: "hardening-cursor",
        cursorType: "slot",
        initialValue: 10,
        run: async () => {
          throw new Error("boom");
        },
      }),
    ).rejects.toThrow("boom");
    expect(await svc.readResumeCursor("hardening-cursor")).toBeNull();

    const result = await svc.runResumable({
      source: "hardening-cursor",
      cursorType: "slot",
      initialValue: 10,
      run: async () => ({ value: 25, result: "ok" }),
    });
    expect(result).toMatchObject({ from: 10, to: 25, result: "ok", advanced: true });
    expect((await svc.readResumeCursor("hardening-cursor"))?.cursorValue).toBe(25);

    const backward = await svc.commitResumeCursor("hardening-cursor", "slot", 20);
    expect(backward).toBe(false);
    expect((await svc.readResumeCursor("hardening-cursor"))?.cursorValue).toBe(25);
  });
});
