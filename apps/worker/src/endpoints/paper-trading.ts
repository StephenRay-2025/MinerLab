import {
  paperBaselineCommandSchema,
  paperBaselineSchema,
  paperCycleSummarySchema,
  paperOrderCommandSchema,
  paperOrderResultSchema,
  paperStatusSchema,
} from "@memelab/contracts";
import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { ok, okContent } from "../middleware/response";
import { createPaperTradingService } from "../services/paper-trading-service";
import type { HandleArgs } from "../types";

/** G4 个人模拟盘状态：虚拟资金基线、账户、对账、最近订单与拒绝原因（Access 保护）。 */
export class PaperTradingStatusEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Paper Trading"],
    summary: "Personal paper trading status, baseline, reconciliation and rejection events",
    operationId: "getPaperTradingStatus",
    responses: {
      "200": { description: "Paper trading status", ...okContent(paperStatusSchema) },
    },
  };

  async handle(c: HandleArgs[0]) {
    return ok(c, await createPaperTradingService({ db: c.env.DB, now: Date.now }).getStatus());
  }
}

/** 手工提交一笔模拟订单（SIM_ONLY，经组合风控与事务账本）。 */
export class PaperOrderEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Paper Trading"],
    summary: "Submit a simulated paper order with portfolio risk checks",
    operationId: "submitPaperOrder",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: paperOrderCommandSchema } },
      },
    },
    responses: {
      "200": { description: "Paper order result", ...okContent(paperOrderResultSchema) },
    },
  };

  async handle(c: HandleArgs[0]) {
    const { body } = await this.getValidatedData();
    const command = paperOrderCommandSchema.parse(body);
    return ok(
      c,
      await createPaperTradingService({ db: c.env.DB, now: Date.now }).submitOrder(command),
    );
  }
}

/** 执行一轮三策略实时信号与模拟下单周期。 */
export class PaperCycleEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Paper Trading"],
    summary: "Run one live-strategy signal and paper execution cycle",
    operationId: "runPaperCycle",
    responses: {
      "200": { description: "Cycle summary", ...okContent(paperCycleSummarySchema) },
    },
  };

  async handle(c: HandleArgs[0]) {
    return ok(c, await createPaperTradingService({ db: c.env.DB, now: Date.now }).runCycle());
  }
}

/** 版本化变更虚拟资金/费用/滑点配置（必须附证据与操作者）。 */
export class PaperBaselineEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Paper Trading"],
    summary: "Update paper trading baseline with mandatory evidence and version bump",
    operationId: "updatePaperBaseline",
    request: {
      body: {
        required: true,
        content: { "application/json": { schema: paperBaselineCommandSchema } },
      },
    },
    responses: {
      "200": { description: "Updated baseline", ...okContent(paperBaselineSchema) },
    },
  };

  async handle(c: HandleArgs[0]) {
    const { body } = await this.getValidatedData();
    const command = paperBaselineCommandSchema.parse(body);
    return ok(
      c,
      await createPaperTradingService({ db: c.env.DB, now: Date.now }).updateBaseline(command),
    );
  }
}

/** 订单审计重放（成交回放与拒绝追溯）。 */
export class PaperReplayEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Paper Trading"],
    summary: "Replay audit trail for a paper order",
    operationId: "replayPaperOrder",
    request: { params: z.object({ orderId: z.string().min(1).max(120) }) },
    responses: {
      "200": {
        description: "Audit entries for the order",
        ...okContent(
          z.array(
            z.object({
              id: z.string(),
              action: z.string(),
              entityType: z.string(),
              entityId: z.string(),
              detail: z.string(),
              createdAt: z.number().int(),
            }),
          ),
        ),
      },
    },
  };

  async handle(c: HandleArgs[0]) {
    const { params } = await this.getValidatedData<typeof this.schema>();
    return ok(
      c,
      await createPaperTradingService({ db: c.env.DB, now: Date.now }).replayOrder(params.orderId),
    );
  }
}
