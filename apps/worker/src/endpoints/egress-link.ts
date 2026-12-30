import { egressLinkStatusSchema } from "@memelab/contracts";
import { OpenAPIRoute } from "chanfana";
import { ok, okContent } from "../middleware/response";
import { createHardeningService } from "../services/hardening-service";
import type { HandleArgs } from "../types";

/** G4 出口回推与熔断联动状态（Access 保护，只含计数与稳定错误码）。 */
export class EgressLinkStatusEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["System"],
    summary: "Egress ingest linkage status: source health, per-source circuits and call counters",
    operationId: "getEgressLinkStatus",
    responses: {
      "200": { description: "Egress link status", ...okContent(egressLinkStatusSchema) },
    },
  };

  async handle(c: HandleArgs[0]) {
    return ok(c, await createHardeningService({ db: c.env.DB }).getEgressLinkStatus());
  }
}
