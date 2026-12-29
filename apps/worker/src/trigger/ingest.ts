import { sourceIdSchema, tickerSchema } from "@memelab/contracts";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { activeCollectionTargets, EGRESS_COLLECTION_ENABLED } from "../providers/availability";
import { findLeaseByIdempotencyKey } from "../repositories/hardening";
import { insertProviderCall, insertTicker, updateSourceHealth } from "../repositories/market-data";
import { MARKET_GLOBAL_CIRCUIT_KEY } from "../scheduler/market-cron";
import { createHardeningService } from "../services/hardening-service";
import type { AppContext } from "../types";
import { getRequestId } from "../middleware/request-id";

/**
 * 策略 C 摄入端点（ADR-0010）：GitHub Actions 以独立出口 IP 采集行情后，
 * 用与 ADR-0009 相同的 HMAC 签名回推到 Worker。
 * - kind="ticker"：写统一 Ticker、调用日志与 healthy 状态。
 * - kind="failure"：不写行情，如实标 down 与稳定错误码。
 * 密钥、签名与 nonce 由 requireTriggerSignature 统一校验，此处只做幂等与落库。
 */
export const ingestBodySchema = z.object({
  kind: z.enum(["ticker", "failure"]),
  source: sourceIdSchema,
  symbol: z.string().min(1).max(128),
  observedAt: z.number().int().positive(),
  cost: z.number().int().min(0).max(100).default(1),
  ticker: tickerSchema.nullable(),
  errorCode: z.string().min(1).max(64).nullable(),
  durationMs: z.number().int().min(0).max(600_000).default(0),
});

function badRequest(message: string): never {
  throw new HTTPException(400, { message });
}

export async function handleIngest(c: AppContext): Promise<Response> {
  let body: z.infer<typeof ingestBodySchema>;
  try {
    body = ingestBodySchema.parse(JSON.parse(c.get("triggerRawBody")));
  } catch {
    throw new HTTPException(400, { message: "Invalid ingest payload" });
  }
  const nonce = c.get("triggerNonce") as string;
  const requestId = getRequestId(c);
  const now = Date.now();

  if (body.kind === "ticker") {
    if (!body.ticker) badRequest("Missing ticker payload");
    if (body.ticker.source !== body.source) badRequest("Ticker source mismatch");
    if (body.errorCode) badRequest("Ticker payload must not carry an error code");
  } else if (!body.errorCode) {
    badRequest("Missing error code for failure report");
  }

  // nonce 幂等：复用 task_lease 的 idempotency_key 唯一性，写入已释放记录保留审计轨迹。
  const duplicate = await findLeaseByIdempotencyKey(c.env.DB, nonce);
  if (duplicate) {
    return c.json(
      {
        ok: true,
        data: {
          source: body.source,
          symbol: body.symbol,
          accepted: false,
          reason: "DUPLICATE",
          requestId,
        },
        meta: { requestId },
      },
      409,
    );
  }

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO task_lease
     (resource_key, owner_id, idempotency_key, acquired_at, expires_at, renewed_at, version, status)
     VALUES (?, ?, ?, ?, ?, ?, 1, 'RELEASED')`,
  )
    .bind(`ingest:${nonce}`, `egress:${nonce}`, nonce, now, now, now)
    .run();

  if (body.kind === "ticker" && body.ticker) {
    await insertTicker(c.env.DB, body.ticker, body.observedAt);
    await insertProviderCall(c.env.DB, {
      id: crypto.randomUUID(),
      source: body.source,
      method: "fetchTicker",
      symbol: body.symbol,
      cost: body.cost,
      status: "success",
      errorCode: null,
      durationMs: body.durationMs,
      observedAt: body.observedAt,
    });
    await updateSourceHealth(c.env.DB, body.source, true, null, body.observedAt);
    // ADR-0010 策略 C：可信出口回推成功即驱动熔断恢复，解除边缘封锁导致的全局安全暂停。
    if (EGRESS_COLLECTION_ENABLED) {
      const hardening = createHardeningService({ db: c.env.DB, now: () => now });
      await hardening.recordEgressRecovery(`provider:${body.source}`);
      await hardening.recordEgressRecovery(MARKET_GLOBAL_CIRCUIT_KEY);
      // 策略 C 下边缘采集源不由 Actions 出口覆盖；出口成功时一并解除其按源熔断，
      // 避免边缘 429 累积 OPEN 后再次触发全局安全暂停。
      for (const target of activeCollectionTargets()) {
        await hardening.recordEgressRecovery(`provider:${target.source}`);
      }
    }
  } else {
    await insertProviderCall(c.env.DB, {
      id: crypto.randomUUID(),
      source: body.source,
      method: "fetchTicker",
      symbol: body.symbol,
      cost: body.cost,
      status: "failed",
      errorCode: body.errorCode,
      durationMs: body.durationMs,
      observedAt: body.observedAt,
    });
    await updateSourceHealth(c.env.DB, body.source, false, body.errorCode, body.observedAt);
  }

  return c.json(
    {
      ok: true,
      data: {
        source: body.source,
        symbol: body.symbol,
        accepted: true,
        reason: "ACCEPTED",
        requestId,
      },
      meta: { requestId },
    },
    200,
  );
}
