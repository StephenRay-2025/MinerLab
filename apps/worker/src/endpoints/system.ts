import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { ok, okContent } from "../middleware/response";
import { getSystemInfo, getSystemStatus } from "../services/system-status";
import type { HandleArgs } from "../types";
import { jobRunSchema } from "./models/base";

const healthState = z.enum(["healthy", "degraded", "down"]);

export class SystemInfoEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["System"],
    summary: "Version, environment and build information",
    operationId: "getSystemInfo",
    responses: {
      "200": {
        description: "System info",
        ...okContent(
          z.object({
            name: z.string(),
            version: z.string(),
            environment: z.string(),
            build: z.object({ target: z.string(), apiVersion: z.string() }),
          }),
        ),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    return ok(c, getSystemInfo(c.env));
  }
}

export class SystemStatusEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["System"],
    summary: "D1, Cron and access status",
    operationId: "getSystemStatus",
    responses: {
      "200": {
        description: "Real system status",
        ...okContent(
          z.object({
            environment: z.string(),
            version: z.string(),
            database: z.object({ status: healthState, checkedAt: z.number().int() }),
            cron: z.object({ lastRun: jobRunSchema.nullable() }),
            access: z.object({
              managementProtected: z.boolean(),
              docsProtectedInProduction: z.boolean(),
            }),
          }),
        ),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    const status = await getSystemStatus(c.env.DB, c.env);
    return ok(c, status);
  }
}
