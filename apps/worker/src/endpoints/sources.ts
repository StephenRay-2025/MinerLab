import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { ok, okContent } from "../middleware/response";
import { listSources } from "../repositories/job-runs";
import type { HandleArgs } from "../types";
import { sourceStatusSchema } from "./models/base";

export class SourcesEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Sources"],
    summary: "Data source configuration status",
    operationId: "listSources",
    responses: {
      "200": {
        description: "Declared sources with real configuration status (initial: not_configured)",
        ...okContent(z.array(sourceStatusSchema)),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    const sources = await listSources(c.env.DB);
    return ok(c, sources);
  }
}
