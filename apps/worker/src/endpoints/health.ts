import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { ok, okContent } from "../middleware/response";
import type { HandleArgs } from "../types";

/** 公开存活检查：仅返回最小信息，不泄露环境、绑定或内部状态。 */
export class HealthEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["System"],
    summary: "Worker liveness probe",
    operationId: "getHealth",
    responses: {
      "200": {
        description: "Worker is alive",
        ...okContent(
          z.object({
            status: z.literal("ok"),
          }),
        ),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    return ok(c, { status: "ok" as const });
  }
}
