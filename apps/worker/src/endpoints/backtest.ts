import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { backtestReportSchema, backtestRunSummarySchema } from "@memelab/contracts";
import { ok, okContent } from "../middleware/response";
import { getBacktestReport, listBacktestRuns } from "../repositories/backtest";
import type { HandleArgs } from "../types";

/**
 * 回测只读端点（v0.8.0）：沿用统一信封与 Zod 响应契约。
 * 主线程在 src/index.ts 注册：
 *   openapi.get("/api/v1/backtests", BacktestRunsEndpoint);
 *   openapi.get("/api/v1/backtests/:runId", BacktestReportEndpoint);
 */

/** GET /api/v1/backtests — 回测运行列表（按创建时间倒序）。 */
export class BacktestRunsEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Backtest"],
    summary: "List backtest runs",
    operationId: "listBacktestRuns",
    responses: {
      "200": {
        description: "Backtest run summaries from D1",
        ...okContent(z.array(backtestRunSummarySchema)),
      },
    },
  };
  async handle(c: HandleArgs[0]) {
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 50) || 50));
    return ok(c, await listBacktestRuns(c.env.DB, limit));
  }
}

/** GET /api/v1/backtests/:runId — 回测报告（含覆盖、指标、基线与限制披露）。 */
export class BacktestReportEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Backtest"],
    summary: "Get a backtest report by runId",
    operationId: "getBacktestReport",
    request: { params: z.object({ runId: z.string().min(1) }) },
    responses: {
      "200": {
        description: "Backtest report or null when runId is unknown",
        ...okContent(backtestReportSchema.nullable()),
      },
    },
  };
  async handle(c: HandleArgs[0]) {
    const { params } = await this.getValidatedData<typeof this.schema>();
    return ok(c, await getBacktestReport(c.env.DB, params.runId));
  }
}
