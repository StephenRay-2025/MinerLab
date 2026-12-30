import {
  correlationGroupCommandSchema,
  correlationGroupSchema,
  killSwitchCommandSchema,
  killSwitchStateSchema,
  portfolioRiskConfigSchema,
  portfolioRiskLimitsSchema,
  portfolioRiskStatusSchema,
} from "@memelab/contracts";
import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { ok, okContent } from "../middleware/response";
import { createPortfolioRiskService } from "../services/portfolio-risk-service";
import type { HandleArgs } from "../types";

/** G3 组合风控状态（Access 保护，只返回非敏感汇总与对账结果）。 */
export class PortfolioRiskStatusEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Portfolio Risk"],
    summary: "Portfolio risk status: kill switch, limits version, exposure and reconciliation",
    operationId: "getPortfolioRiskStatus",
    responses: {
      "200": { description: "Portfolio risk status", ...okContent(portfolioRiskStatusSchema) },
    },
  };

  async handle(c: HandleArgs[0]) {
    return ok(c, await createPortfolioRiskService({ db: c.env.DB, now: Date.now }).getStatus());
  }
}

/** 一键 Kill Switch（ACTIVATE / RELEASE），写入 incident_log 并联动安全暂停。 */
export class KillSwitchEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Portfolio Risk"],
    summary: "Activate or release the portfolio Kill Switch",
    operationId: "applyKillSwitch",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: killSwitchCommandSchema } },
      },
    },
    responses: { "200": { description: "Kill switch state", ...okContent(killSwitchStateSchema) } },
  };

  async handle(c: HandleArgs[0]) {
    const { body } = await this.getValidatedData();
    const command = killSwitchCommandSchema.parse(body);
    const state = await createPortfolioRiskService({
      db: c.env.DB,
      now: Date.now,
    }).applyKillSwitch(command);
    return ok(c, state);
  }
}

const limitsCommandSchema = z.object({
  limits: portfolioRiskLimitsSchema,
  evidence: z.string().trim().min(4).max(500),
  actor: z.string().trim().min(1).max(80),
});

/** 限额版本变更：必须提供回测/评审证据与操作者标识。 */
export class PortfolioRiskLimitsEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Portfolio Risk"],
    summary: "Update portfolio risk limits with mandatory evidence and version bump",
    operationId: "updatePortfolioRiskLimits",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: limitsCommandSchema } },
      },
    },
    responses: {
      "200": { description: "Updated limits config", ...okContent(portfolioRiskConfigSchema) },
    },
  };

  async handle(c: HandleArgs[0]) {
    const { body } = await this.getValidatedData();
    const command = limitsCommandSchema.parse(body);
    const config = await createPortfolioRiskService({
      db: c.env.DB,
      now: Date.now,
    }).updateLimits(command.limits, command.evidence, command.actor);
    return ok(c, config);
  }
}

/** 显式相关性组配置：全量替换，必须附证据（不自动推断相关性）。 */
export class CorrelationGroupsEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Portfolio Risk"],
    summary: "Replace explicit correlation groups with mandatory evidence",
    operationId: "updateCorrelationGroups",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: correlationGroupCommandSchema } },
      },
    },
    responses: {
      "200": {
        description: "Updated correlation groups",
        ...okContent(z.array(correlationGroupSchema)),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    const { body } = await this.getValidatedData();
    const command = correlationGroupCommandSchema.parse(body);
    const groups = await createPortfolioRiskService({
      db: c.env.DB,
      now: Date.now,
    }).updateCorrelationGroups(command.groups, command.evidence, command.actor);
    return ok(c, groups);
  }
}
