import { healthReportSchema } from "@memelab/contracts";
import { OpenAPIRoute } from "chanfana";
import { ok, okContent } from "../middleware/response";
import { createHardeningService } from "../services/hardening-service";
import type { HandleArgs } from "../types";

/**
 * 公开健康检查（v0.9.0 扩展）：
 * 保留 data.status 与 {ok,data,meta} 信封，新增 checkedAt / leaseOrPause / circuit 摘要。
 * 只返回非敏感状态；D1 异常时降级为 degraded，不泄露错误细节或密钥。
 */
export class HealthEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["System"],
    summary: "Worker health probe with hardening summary",
    operationId: "getHealth",
    responses: {
      "200": {
        description: "Worker health status",
        ...okContent(healthReportSchema),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    const report = await createHardeningService({ db: c.env.DB }).getHealthReport();
    return ok(c, report);
  }
}
