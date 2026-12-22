import { hardeningStatusSchema, incidentRecordSchema } from "@memelab/contracts";
import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { ok, okContent } from "../middleware/response";
import { createHardeningService } from "../services/hardening-service";
import type { HandleArgs } from "../types";

/** v0.9.0 加固状态端点：只返回非敏感状态摘要，供主线程在 index.ts 注册。 */
export class HardeningStatusEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["System"],
    summary: "Hardening status: circuit breaker, rate limit, safety pause and recent incidents",
    operationId: "getHardeningStatus",
    responses: {
      "200": {
        description: "Hardening status",
        ...okContent(hardeningStatusSchema),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    const status = await createHardeningService({ db: c.env.DB }).getStatus();
    return ok(c, status);
  }
}

/** 最近事件列表（最多 50 条，按时间倒序）。 */
export class IncidentsEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["System"],
    summary: "Recent hardening incidents (sanitized messages only)",
    operationId: "getIncidents",
    responses: {
      "200": {
        description: "Incident list",
        ...okContent(z.array(incidentRecordSchema)),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    const incidents = await createHardeningService({ db: c.env.DB }).getIncidents(50);
    return ok(c, incidents);
  }
}
