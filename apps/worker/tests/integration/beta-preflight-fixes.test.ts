import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { getSafetyPause } from "../../src/repositories/hardening";
import { collectTickers } from "../../src/services/market-collector";
import { createHardeningService } from "../../src/services/hardening-service";
import {
  MARKET_GLOBAL_CIRCUIT_KEY,
  MARKET_JOB,
  runMarketCollection,
} from "../../src/scheduler/market-cron";

const NOW = 2_000_000;

async function latestJobRun(): Promise<Record<string, unknown> | null> {
  return env.DB.prepare(
    `SELECT status, error_code, metadata_json FROM job_runs
     WHERE job_name = ? ORDER BY started_at DESC LIMIT 1`,
  )
    .bind(MARKET_JOB)
    .first<Record<string, unknown>>();
}

describe("Beta preflight fixes", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM job_runs"),
      env.DB.prepare("DELETE FROM circuit_breaker_state"),
      env.DB.prepare("DELETE FROM incident_log"),
      env.DB.prepare("DELETE FROM provider_call_log"),
      env.DB.prepare("UPDATE source_status SET status = 'not_configured', last_error_code = NULL"),
    ]);
  });

  it("P1-2/P2-2: all-source failure opens circuit, pauses tasks and skips next run", async () => {
    const calls = { count: 0 };
    const failingFetch = (async () => {
      calls.count += 1;
      throw new Error("simulated network failure");
    }) as typeof fetch;

    await runMarketCollection(
      env.DB,
      failingFetch,
      NOW,
      [{ source: "binance", symbol: "BTC/USDT" }],
      undefined,
      false,
    );

    const first = await latestJobRun();
    expect(first?.status).toBe("failed");
    expect(first?.error_code).toBe("ALL_SOURCES_FAILED");
    expect(calls.count).toBeGreaterThan(0);

    const circuit = await env.DB.prepare(
      "SELECT state FROM circuit_breaker_state WHERE breaker_key = ?",
    )
      .bind(MARKET_GLOBAL_CIRCUIT_KEY)
      .first<Record<string, unknown>>();
    expect(circuit?.state).toBe("OPEN");

    const incident = await env.DB.prepare(
      "SELECT kind FROM incident_log WHERE kind = 'CIRCUIT_OPEN' ORDER BY created_at DESC LIMIT 1",
    ).first<Record<string, unknown>>();
    expect(incident?.kind).toBe("CIRCUIT_OPEN");

    const pause = await getSafetyPause(env.DB, NOW);
    expect(pause.active).toBe(true);

    const callsAfterFirst = calls.count;
    await runMarketCollection(
      env.DB,
      failingFetch,
      NOW,
      [{ source: "binance", symbol: "BTC/USDT" }],
      undefined,
      false,
    );
    expect(calls.count).toBe(callsAfterFirst); // 暂停期间零外部调用

    const second = await latestJobRun();
    expect(second?.status).toBe("skipped");
    expect(second?.error_code).toBe("SAFETY_PAUSE");
  });

  it("P1-2 recovery: cooldown expiry allows HALF_OPEN probe and clears safety pause", async () => {
    const failingFetch = (async () => {
      throw new Error("simulated network failure");
    }) as typeof fetch;
    await runMarketCollection(
      env.DB,
      failingFetch,
      NOW,
      [{ source: "binance", symbol: "BTC/USDT" }],
      undefined,
      false,
    );
    expect((await getSafetyPause(env.DB, NOW)).active).toBe(true);

    // 冷却窗口内保持快速失败，零外部调用
    let calls = 0;
    const countingFetch = (async () => {
      calls += 1;
      throw new Error("simulated network failure");
    }) as typeof fetch;
    await runMarketCollection(
      env.DB,
      countingFetch,
      NOW + 59_000,
      [{ source: "binance", symbol: "BTC/USDT" }],
      undefined,
      false,
    );
    expect(calls).toBe(0);
    expect((await getSafetyPause(env.DB, NOW + 59_000)).active).toBe(true);

    // 冷却到期后 HALF_OPEN 探针成功 → 熔断关闭、全局安全暂停解除
    const okFetch = (async () =>
      new Response(
        JSON.stringify({
          symbol: "BTCUSDT",
          openPrice: "49000",
          highPrice: "50000",
          lowPrice: "48000",
          lastPrice: "49500",
          volume: "1000",
          quoteVolume: "49500000",
          bidPrice: "49490",
          askPrice: "49510",
          closeTime: NOW + 61_000,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch;
    await runMarketCollection(
      env.DB,
      okFetch,
      NOW + 61_000,
      [{ source: "binance", symbol: "BTC/USDT" }],
      undefined,
      false,
    );
    expect((await getSafetyPause(env.DB, NOW + 61_000)).active).toBe(false);
    const circuit = await env.DB.prepare(
      "SELECT state FROM circuit_breaker_state WHERE breaker_key = ?",
    )
      .bind(MARKET_GLOBAL_CIRCUIT_KEY)
      .first<Record<string, unknown>>();
    expect(circuit?.state).toBe("CLOSED");
  });

  it("P1-3: /health degrades only when configured sources are all down", async () => {
    const service = createHardeningService({ db: env.DB, now: () => NOW });
    const totalSourcesRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM source_status").first<{
      n: number;
    }>();
    const totalSources = Number(totalSourcesRow?.n);
    const initial = await service.getHealthReport();
    expect(initial.status).toBe("ok");
    expect(initial.dataChain.unconfiguredSources).toBe(totalSources);
    expect(initial.dataChain.downSources).toBe(0);

    await env.DB.prepare("UPDATE source_status SET status = 'down'").run();
    const degraded = await service.getHealthReport();
    expect(degraded.status).toBe("degraded");
    expect(degraded.dataChain.downSources).toBe(totalSources);
    expect(degraded.dataChain.unconfiguredSources).toBe(0);
  });

  it("P2-1: failed provider call records real wall-clock duration", async () => {
    const slowReject = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      throw new Error("timeout");
    }) as typeof fetch;

    const results = await collectTickers({
      db: env.DB,
      fetch: slowReject,
      now: () => NOW,
      targets: [{ source: "binance", symbol: "BTC/USDT" }],
      timeoutMs: 5,
    });

    expect(results[0].ok).toBe(false);
    expect(results[0].durationMs).toBeGreaterThanOrEqual(10);
    const row = await env.DB.prepare(
      "SELECT duration_ms FROM provider_call_log WHERE source = 'binance' ORDER BY observed_at DESC LIMIT 1",
    ).first<Record<string, unknown>>();
    expect(Number(row?.duration_ms)).toBeGreaterThanOrEqual(10);
  });

  it("P2-2: an OPEN collection circuit skips the run without external calls", async () => {
    // 熔断门禁使用真实墙钟，测试数据必须以真实时间为基准，否则会被误判为冷却结束。
    const realNow = Date.now();
    await env.DB.prepare(
      `INSERT INTO circuit_breaker_state
       (breaker_key, state, failure_count, success_count, opened_at, next_probe_at, last_error_code, updated_at)
       VALUES (?, 'OPEN', 1, 0, ?, ?, 'ALL_SOURCES_FAILED', ?)`,
    )
      .bind(MARKET_GLOBAL_CIRCUIT_KEY, realNow - 1, realNow + 60_000, realNow)
      .run();

    let called = 0;
    const fetchSpy = (async () => {
      called += 1;
      throw new Error("should not be called");
    }) as typeof fetch;

    await runMarketCollection(
      env.DB,
      fetchSpy,
      realNow,
      [{ source: "binance", symbol: "BTC/USDT" }],
      undefined,
      false,
    );

    expect(called).toBe(0);
    const run = await latestJobRun();
    expect(run?.status).toBe("skipped");
    expect(run?.error_code).toBe("CIRCUIT_OPEN");
  });
});
