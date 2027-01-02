import { env, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CIRCUIT_OPTIONS } from "../../src/hardening/circuit-breaker";
import { MARKET_GLOBAL_CIRCUIT_KEY } from "../../src/scheduler/market-cron";
import { createHardeningService } from "../../src/services/hardening-service";
import { buildSigningString, computeHmacSha256 } from "../../src/trigger/signature";

const SECRET = "test-trigger-secret-0123456789";
const PATH = "/api/internal/ingest";
const BASE = "http://local.test";

async function signedIngest(body: string, nonce = crypto.randomUUID()) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await computeHmacSha256(
    SECRET,
    buildSigningString(Number(timestamp), "POST", PATH, body),
  );
  return SELF.fetch(`${BASE}${PATH}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-MemeLab-Timestamp": timestamp,
      "X-MemeLab-Nonce": nonce,
      "X-MemeLab-Signature": signature,
    },
    body,
  });
}

const ticker = {
  symbol: "BTC/USDT",
  source: "binance",
  timestamp: 1_800_000_000_000,
  open: null,
  high: null,
  low: null,
  close: 60000,
  last: 60000,
  volume: 1000,
  quoteVolume: 60_000_000,
  bid: 59999,
  ask: 60001,
  quality: "fresh",
  raw: null,
};

describe("signed ingest endpoint (ADR-0010)", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM task_lease"),
      env.DB.prepare("DELETE FROM provider_call_log"),
      env.DB.prepare("DELETE FROM market_ticker"),
      env.DB.prepare(
        "UPDATE source_status SET status = 'not_configured', last_checked_at = NULL, last_success_at = NULL, last_error_code = NULL",
      ),
    ]);
  });

  it("persists a signed ticker and upgrades source health", async () => {
    const body = JSON.stringify({
      kind: "ticker",
      source: "binance",
      symbol: "BTC/USDT",
      observedAt: 1_800_000_000_000,
      cost: 1,
      durationMs: 120,
      ticker,
      errorCode: null,
    });
    const res = await signedIngest(body);
    expect(res.status).toBe(200);
    const parsed = (await res.json()) as { data: { accepted: boolean } };
    expect(parsed.data.accepted).toBe(true);

    const source = await env.DB.prepare(
      "SELECT status, last_error_code FROM source_status WHERE source_id = 'binance'",
    ).first<Record<string, unknown>>();
    expect(source).toMatchObject({ status: "healthy", last_error_code: null });

    const call = await env.DB.prepare(
      "SELECT status, duration_ms FROM provider_call_log WHERE source = 'binance' ORDER BY observed_at DESC LIMIT 1",
    ).first<Record<string, unknown>>();
    expect(call).toMatchObject({ status: "success", duration_ms: 120 });

    const stored = await env.DB.prepare(
      "SELECT last FROM market_ticker WHERE source = 'binance' ORDER BY observed_at DESC LIMIT 1",
    ).first<Record<string, unknown>>();
    expect(Number(stored?.last)).toBe(60000);
  });

  it("records a failure report honestly without fabricating a ticker", async () => {
    const body = JSON.stringify({
      kind: "failure",
      source: "bitget",
      symbol: "BTC/USDT",
      observedAt: 1_800_000_000_000,
      cost: 1,
      durationMs: 3000,
      ticker: null,
      errorCode: "UPSTREAM_IP_BLOCKED",
    });
    const res = await signedIngest(body);
    expect(res.status).toBe(200);

    const source = await env.DB.prepare(
      "SELECT status, last_error_code, last_success_at FROM source_status WHERE source_id = 'bitget'",
    ).first<Record<string, unknown>>();
    expect(source).toMatchObject({ status: "down", last_error_code: "UPSTREAM_IP_BLOCKED" });
    expect(source?.last_success_at).toBeNull();

    const tickers = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM market_ticker WHERE source = 'bitget'",
    ).first<Record<string, unknown>>();
    expect(Number(tickers?.total)).toBe(0);
  });

  it("rejects replayed nonce with 409 DUPLICATE", async () => {
    const body = JSON.stringify({
      kind: "failure",
      source: "solana_rpc",
      symbol: "SOL",
      observedAt: 1_800_000_000_000,
      cost: 1,
      durationMs: 10,
      ticker: null,
      errorCode: "UPSTREAM_IP_BLOCKED",
    });
    const nonce = `ingest-nonce-${crypto.randomUUID()}`;
    expect((await signedIngest(body, nonce)).status).toBe(200);
    const replay = await signedIngest(body, nonce);
    expect(replay.status).toBe(409);
    const parsed = (await replay.json()) as { data: { reason: string } };
    expect(parsed.data.reason).toBe("DUPLICATE");
  });

  it("rejects source mismatch and malformed payloads", async () => {
    const mismatch = JSON.stringify({
      kind: "ticker",
      source: "binance",
      symbol: "BTC/USDT",
      observedAt: 1_800_000_000_000,
      ticker: { ...ticker, source: "bitget" },
      errorCode: null,
    });
    expect((await signedIngest(mismatch)).status).toBe(400);
    expect((await signedIngest("not-json")).status).toBe(400);
  });

  it("egress ticker ingest closes circuit and clears safety pause", async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM circuit_breaker_state"),
      env.DB.prepare("DELETE FROM incident_log"),
    ]);
    const now = Date.now();
    const hardening = createHardeningService({
      db: env.DB,
      now: () => now,
      circuitOptions: { ...DEFAULT_CIRCUIT_OPTIONS, failureThreshold: 1 },
    });
    await hardening.recordCircuitFailure(MARKET_GLOBAL_CIRCUIT_KEY, "ALL_SOURCES_FAILED");
    for (let i = 0; i < 3; i += 1) {
      await hardening.recordCircuitFailure("provider:dex_screener", "RATE_LIMIT_EXCEEDED");
    }
    expect((await hardening.getSafetyPause()).active).toBe(true);

    const body = JSON.stringify({
      kind: "ticker",
      source: "binance",
      symbol: "BTC/USDT",
      observedAt: now,
      cost: 1,
      durationMs: 120,
      ticker: { ...ticker, timestamp: now },
      errorCode: null,
    });
    expect((await signedIngest(body)).status).toBe(200);

    const circuit = await env.DB.prepare(
      "SELECT state FROM circuit_breaker_state WHERE breaker_key = ?",
    )
      .bind(MARKET_GLOBAL_CIRCUIT_KEY)
      .first<Record<string, unknown>>();
    expect(circuit?.state).toBe("CLOSED");
    // OP-2 收敛后边缘目标为空；可信出口回推解除回推源自身与全局暂停，不掩盖边缘历史熔断。
    const egressCircuit = await env.DB.prepare(
      "SELECT state FROM circuit_breaker_state WHERE breaker_key = 'provider:binance'",
    ).first<Record<string, unknown>>();
    expect(egressCircuit?.state).toBe("CLOSED");
    expect((await hardening.getSafetyPause()).active).toBe(false);

    const incidents = await env.DB.prepare(
      "SELECT kind FROM incident_log ORDER BY created_at DESC",
    ).all<Record<string, unknown>>();
    const kinds = (incidents.results ?? []).map((row) => String(row.kind));
    expect(kinds).toContain("RECOVERY");
    expect(kinds).toContain("RESUME");
  });

  it("egress failure ingest counts per-source circuit failure without pausing every task", async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM circuit_breaker_state"),
      env.DB.prepare("DELETE FROM incident_log"),
    ]);
    const now = Date.now();
    const body = JSON.stringify({
      kind: "failure",
      source: "binance",
      symbol: "BTC/USDT",
      observedAt: now,
      cost: 1,
      durationMs: 90,
      ticker: null,
      errorCode: "EXCHANGE_NOT_AVAILABLE",
    });
    expect((await signedIngest(body)).status).toBe(200);

    const circuit = await env.DB.prepare(
      "SELECT state, failure_count, last_error_code FROM circuit_breaker_state WHERE breaker_key = 'provider:binance'",
    ).first<Record<string, unknown>>();
    expect(Number(circuit?.failure_count)).toBe(1);
    expect(circuit?.last_error_code).toBe("EXCHANGE_NOT_AVAILABLE");

    // 单源失败不升级为全局安全暂停：整体停机由全局熔断、Kill Switch 与数据链质量闸负责。
    const hardening = createHardeningService({ db: env.DB, now: () => now });
    expect((await hardening.getSafetyPause()).active).toBe(false);

    const incidents = await env.DB.prepare(
      "SELECT kind FROM incident_log ORDER BY created_at DESC",
    ).all<Record<string, unknown>>();
    expect((incidents.results ?? []).map((r) => String(r.kind))).toContain("FAILURE");
  });

  it("stale egress ticker does not close an open circuit", async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM circuit_breaker_state"),
      env.DB.prepare("DELETE FROM incident_log"),
    ]);
    const now = Date.now();
    const hardening = createHardeningService({
      db: env.DB,
      now: () => now,
      circuitOptions: { ...DEFAULT_CIRCUIT_OPTIONS, failureThreshold: 1 },
    });
    await hardening.recordCircuitFailure("provider:binance", "EXCHANGE_NOT_AVAILABLE");
    expect(
      (
        await env.DB.prepare(
          "SELECT state FROM circuit_breaker_state WHERE breaker_key = 'provider:binance'",
        ).first<Record<string, unknown>>()
      )?.state,
    ).toBe("OPEN");

    const staleBody = JSON.stringify({
      kind: "ticker",
      source: "binance",
      symbol: "BTC/USDT",
      observedAt: now - 30 * 60_000,
      cost: 1,
      durationMs: 120,
      ticker: { ...ticker, timestamp: now - 30 * 60_000 },
      errorCode: null,
    });
    expect((await signedIngest(staleBody)).status).toBe(200);

    const circuit = await env.DB.prepare(
      "SELECT state FROM circuit_breaker_state WHERE breaker_key = 'provider:binance'",
    ).first<Record<string, unknown>>();
    expect(circuit?.state).toBe("OPEN");
  });

  it("exposes egress link linkage status with real counters", async () => {
    const now = Date.now();
    const body = JSON.stringify({
      kind: "ticker",
      source: "bitget",
      symbol: "BTC/USDT",
      observedAt: now,
      cost: 1,
      durationMs: 120,
      ticker: { ...ticker, source: "bitget", timestamp: now },
      errorCode: null,
    });
    expect((await signedIngest(body)).status).toBe(200);

    const res = await SELF.fetch("http://local.test/api/v1/egress/link");
    expect(res.status).toBe(200);
    const payload = (await res.json()) as {
      ok: boolean;
      data: {
        enabled: boolean;
        calls: { success24h: number; failed24h: number };
        dataChain: { healthy: number; down: number };
        sources: Array<{ sourceId: string; status: string }>;
      };
    };
    expect(payload.ok).toBe(true);
    expect(payload.data.enabled).toBe(true);
    expect(payload.data.calls.success24h).toBeGreaterThanOrEqual(1);
    expect(payload.data.sources.find((s) => s.sourceId === "bitget")?.status).toBe("healthy");
  });
});
