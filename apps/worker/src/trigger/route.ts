import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { getSafetyPause, releaseLease } from "../repositories/hardening";
import { createHardeningService } from "../services/hardening-service";
import type { AppContext, AppEnv } from "../types";
import { getRequestId } from "../middleware/request-id";
import {
  computeHmacSha256,
  constantTimeEqual,
  isFreshTimestamp,
  NONCE_HEADER,
  parseSignedHeaders,
  SIGNATURE_HEADER,
  buildSigningString,
  TIMESTAMP_HEADER,
} from "./signature";
import {
  isTriggerTask,
  runTriggeredTask,
  taskLeaseKey,
  taskTtlMs,
  type TriggerTask,
} from "./tasks";

/** 请求体契约：只接受白名单任务与可选 idempotencyKey。 */
export const triggerBodySchema = z.object({
  task: z.string().min(1),
  schedule: z.string().max(64).optional(),
});

export interface TriggerResult {
  task: TriggerTask;
  accepted: boolean;
  reason: "ACCEPTED" | "DUPLICATE" | "HELD";
  requestId: string;
}

/**
 * 触发端点鉴权中间件（ADR-0009）：
 * - 共享密钥 TRIGGER_SECRET 通过 Wrangler Secret 注入，不入库、不写 vars。
 * - 校验 HMAC-SHA256 签名、时间戳窗口与请求头格式。
 * - 不依赖 Cloudflare Access（GitHub Actions 无法提供 Access 断言头）。
 */
export const requireTriggerSignature = createMiddleware<AppEnv>(async (c, next) => {
  const secret = (c.env as Env & { TRIGGER_SECRET?: string }).TRIGGER_SECRET;
  if (!secret || secret.length < 16) {
    throw new HTTPException(503, { message: "Scheduler is not configured" });
  }

  const headers = parseSignedHeaders({
    timestamp: c.req.header(TIMESTAMP_HEADER) ?? null,
    nonce: c.req.header(NONCE_HEADER) ?? null,
    signature: c.req.header(SIGNATURE_HEADER) ?? null,
  });
  if (!headers) throw new HTTPException(401, { message: "Invalid trigger signature" });

  const now = Date.now();
  if (!isFreshTimestamp(headers.timestamp, Math.floor(now / 1000))) {
    throw new HTTPException(401, { message: "Stale trigger timestamp" });
  }

  const rawBody = await c.req.text();
  const expected = await computeHmacSha256(
    secret,
    buildSigningString(headers.timestamp, c.req.method, c.req.path, rawBody),
  );
  if (!constantTimeEqual(expected, headers.signature)) {
    throw new HTTPException(401, { message: "Invalid trigger signature" });
  }

  // 签名校验通过后才解析 JSON，避免把不可信 body 交给 Zod 前产生副作用。
  let parsed: z.infer<typeof triggerBodySchema>;
  try {
    parsed = triggerBodySchema.parse(JSON.parse(rawBody));
  } catch {
    throw new HTTPException(400, { message: "Invalid trigger payload" });
  }
  if (!isTriggerTask(parsed.task)) {
    throw new HTTPException(400, { message: "Unknown trigger task" });
  }

  c.set("triggerBody", parsed);
  c.set("triggerNonce", headers.nonce);
  await next();
});

/** 触发端点：先拿租约（nonce 幂等），再后台执行任务并返回 202。 */
export async function handleTrigger(c: AppContext): Promise<Response> {
  const body = c.get("triggerBody") as z.infer<typeof triggerBodySchema>;
  const nonce = c.get("triggerNonce") as string;
  const requestId = getRequestId(c);
  const task = body.task as TriggerTask;
  const now = Date.now();
  const service = createHardeningService({ db: c.env.DB, now: () => now });
  const resourceKey = taskLeaseKey(task);
  const ownerId = `trigger:${nonce}`;

  const decision = await service.acquireLease({
    resourceKey,
    ownerId,
    idempotencyKey: nonce,
    ttlMs: taskTtlMs(task),
  });

  if (!decision.granted) {
    const reason = decision.reason === "DUPLICATE" ? "DUPLICATE" : "HELD";
    const status = reason === "DUPLICATE" ? 409 : 202;
    return c.json(
      {
        ok: true,
        data: { task, accepted: false, reason, requestId } satisfies TriggerResult,
        meta: { requestId },
      },
      status,
    );
  }

  c.executionCtx.waitUntil(
    (async () => {
      try {
        await runTriggeredTask(task, c.env.DB, fetch, now);
      } finally {
        await releaseLease(c.env.DB, { resourceKey, ownerId, idempotencyKey: nonce }, Date.now());
      }
    })(),
  );

  return c.json(
    {
      ok: true,
      data: {
        task,
        accepted: true,
        reason: "ACCEPTED",
        requestId,
      } satisfies TriggerResult,
      meta: { requestId },
    },
    202,
  );
}

/** 供运维查询租约状态（仅读取，不触发任务）。 */
export async function getTriggerLeaseState(c: AppContext): Promise<Response> {
  const task = c.req.query("task") ?? "";
  if (!isTriggerTask(task)) throw new HTTPException(400, { message: "Unknown trigger task" });
  const lease = await getSafetyPause(c.env.DB, Date.now());
  return c.json(
    {
      ok: true,
      data: {
        task,
        resourceKey: taskLeaseKey(task),
        safetyPaused: lease.active,
        pauseReason: lease.reason,
      },
      meta: { requestId: getRequestId(c) },
    },
    200,
  );
}
