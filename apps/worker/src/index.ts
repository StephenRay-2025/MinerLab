import { fromHono } from "chanfana";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { BacktestReportEndpoint, BacktestRunsEndpoint } from "./endpoints/backtest";
import { HardeningStatusEndpoint, IncidentsEndpoint } from "./endpoints/hardening";
import {
  MarketTickersEndpoint,
  OverviewEndpoint,
  PortfolioEndpoint,
  RiskEndpoint,
  SignalsEndpoint,
  TokenDetailEndpoint,
  TokensEndpoint,
  TradesEndpoint,
} from "./endpoints/dashboard";
import { EgressLinkStatusEndpoint } from "./endpoints/egress-link";
import { HealthEndpoint } from "./endpoints/health";
import {
  PaperBaselineEndpoint,
  PaperCycleEndpoint,
  PaperOrderEndpoint,
  PaperReplayEndpoint,
  PaperTradingStatusEndpoint,
} from "./endpoints/paper-trading";
import {
  CorrelationGroupsEndpoint,
  KillSwitchEndpoint,
  PortfolioRiskLimitsEndpoint,
  PortfolioRiskStatusEndpoint,
} from "./endpoints/portfolio-risk";
import { handleIngest } from "./trigger/ingest";
import { getTriggerLeaseState, handleTrigger, requireTriggerSignature } from "./trigger/route";
import { SourcesEndpoint } from "./endpoints/sources";
import { SystemInfoEndpoint, SystemStatusEndpoint } from "./endpoints/system";
import { requireDocsAccess, requireManagementAuth } from "./middleware/auth";
import { corsMiddleware, envValidationMiddleware } from "./middleware/cors";
import { onError } from "./middleware/error-handler";
import { requestIdMiddleware } from "./middleware/request-id";
import type { TaskCategory } from "./hardening/safety-pause";
import { runHealthProbe } from "./scheduler/cron";
import { createHardeningService, SafetyPauseError } from "./services/hardening-service";
import { runDiscovery } from "./scheduler/discovery-cron";
import { runHardeningMaintenance } from "./scheduler/hardening-cron";
import { runMarketCollection } from "./scheduler/market-cron";
import { runRiskEvaluation } from "./scheduler/risk-cron";
import { runSignalShadow } from "./scheduler/signal-cron";
import { createPaperTradingService } from "./services/paper-trading-service";
import type { AppEnv } from "./types";

const app = new Hono<AppEnv>();

// 中间件顺序：request id -> 环境校验 -> CORS -> 全局错误处理
app.use("*", requestIdMiddleware);
app.use("*", envValidationMiddleware);
app.use("*", corsMiddleware);
app.onError(onError);

// 文档页与 openapi.json 的生产保护（本地/预览公开，便于调试与契约导出）。
for (const path of ["/", "/openapi.json", "/openapi.yaml"]) {
  app.use(path, requireDocsAccess);
}

// 管理 API 保护：chanfana 2.8.3 的 get() 不支持「中间件 + 端点」链式，
// 因此在底层 Hono app 上按路径挂载鉴权中间件。
app.use("/api/v1/*", requireManagementAuth);

// 外部调度器触发端点（ADR-0009）：独立于 Cloudflare Access，使用 HMAC 签名鉴权。
// 不纳入 OpenAPI 文档，避免暴露内部调度入口。
app.post("/api/internal/trigger", requireTriggerSignature, handleTrigger);
app.get("/api/internal/trigger/state", requireTriggerSignature, getTriggerLeaseState);
// 策略 C：GitHub Actions 出口采集结果回推（ADR-0010）。
app.post("/api/internal/ingest", requireTriggerSignature, handleIngest);

// 未匹配路由也返回统一错误信封。
app.notFound((c) =>
  c.json(
    {
      ok: false,
      error: { code: "NOT_FOUND", message: "Route not found", details: [] },
      meta: { requestId: c.get("requestId") ?? "unknown" },
    },
    404 as ContentfulStatusCode,
  ),
);

// OpenAPI registry：文档页 / 与 /openapi.json 由 Chanfana 自动生成。
const openapi = fromHono(app, {
  docs_url: "/",
  openapi_url: "/openapi.json",
  schema: {
    info: {
      title: "MemeLab API",
      version: "0.1.0-foundation",
      description: "MemeLab foundation API - system health, status and data source configuration.",
    },
  },
});

// 公开端点：进程存活检查（返回最小信息）。
openapi.get("/health", HealthEndpoint);

// 管理端点：鉴权已由 app.use('/api/v1/*') 统一施加。
openapi.get("/api/v1/system/info", SystemInfoEndpoint);
openapi.get("/api/v1/system/status", SystemStatusEndpoint);
openapi.get("/api/v1/sources", SourcesEndpoint);

// Dashboard 业务读取端点（v0.7.0）：数据来自真实 D1，由 app.use('/api/v1/*') 统一鉴权。
openapi.get("/api/v1/overview", OverviewEndpoint);
openapi.get("/api/v1/markets/tickers", MarketTickersEndpoint);
openapi.get("/api/v1/tokens", TokensEndpoint);
openapi.get("/api/v1/tokens/:tokenId", TokenDetailEndpoint);
openapi.get("/api/v1/signals", SignalsEndpoint);
openapi.get("/api/v1/portfolio", PortfolioEndpoint);
openapi.get("/api/v1/trades", TradesEndpoint);
openapi.get("/api/v1/risk/evaluations", RiskEndpoint);

// Backtesting 只读端点（v0.8.0）：回测报告与运行列表来自真实 D1。
openapi.get("/api/v1/backtests", BacktestRunsEndpoint);
openapi.get("/api/v1/backtests/:runId", BacktestReportEndpoint);

// Hardening 只读端点（v0.9.0）：熔断/限流/安全暂停摘要与事件列表。
openapi.get("/api/v1/hardening/status", HardeningStatusEndpoint);
openapi.get("/api/v1/incidents", IncidentsEndpoint);
openapi.get("/api/v1/egress/link", EgressLinkStatusEndpoint);

// G3 组合风控与 Kill Switch 端点（v1/* 统一由 Access 保护）。
openapi.get("/api/v1/portfolio/risk", PortfolioRiskStatusEndpoint);
openapi.post("/api/v1/portfolio/kill-switch", KillSwitchEndpoint);
openapi.post("/api/v1/portfolio/risk/limits", PortfolioRiskLimitsEndpoint);
openapi.post("/api/v1/portfolio/correlation-groups", CorrelationGroupsEndpoint);

// G4 个人模拟盘执行端点（v1/* 统一由 Access 保护，SIM_ONLY 不变）。
openapi.get("/api/v1/paper-trading/status", PaperTradingStatusEndpoint);
openapi.post("/api/v1/paper-trading/orders", PaperOrderEndpoint);
openapi.post("/api/v1/paper-trading/run", PaperCycleEndpoint);
openapi.post("/api/v1/paper-trading/baseline", PaperBaselineEndpoint);
openapi.get("/api/v1/paper-trading/replay/:orderId", PaperReplayEndpoint);

/**
 * Cron 统一安全暂停守卫：暂停时静默跳过业务任务，健康/维护任务不受影响。
 * 守卫异常不向 Cron 抛出，避免外部故障演变为 500。
 */
async function runGuardedCron(
  db: D1Database,
  category: TaskCategory,
  task: () => Promise<void>,
): Promise<void> {
  try {
    await createHardeningService({ db }).assertTaskAllowed(category);
    await task();
  } catch (err) {
    if (err instanceof SafetyPauseError) return;
    throw err;
  }
}

/**
 * Worker 默认导出：同时提供 HTTP 与 Cron 入口。
 * Cron 仅做内部健康巡检并写 job_runs；waitUntil 保证异步写入不被提前终止。
 */
export default {
  fetch: app.fetch,
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // 健康巡检始终执行；市场采集按 cron 表达式区分，避免与 15 分钟巡检同频。
    ctx.waitUntil(runHealthProbe(env.DB));
    if (controller.cron === "*/2 * * * *") {
      ctx.waitUntil(runMarketCollection(env.DB, fetch));
    }
    if (controller.cron === "*/10 * * * *") {
      ctx.waitUntil(runGuardedCron(env.DB, "COLLECTION", () => runDiscovery(env.DB, fetch)));
    }
    if (controller.cron === "*/30 * * * *") {
      ctx.waitUntil(runGuardedCron(env.DB, "SIGNAL", () => runRiskEvaluation(env.DB, fetch)));
    }
    if (controller.cron === "*/20 * * * *") {
      ctx.waitUntil(runGuardedCron(env.DB, "SIGNAL", () => runSignalShadow(env.DB)));
    }
    if (controller.cron === "*/15 * * * *") {
      ctx.waitUntil(
        runGuardedCron(env.DB, "TRADING", async () => {
          await createPaperTradingService({ db: env.DB, now: Date.now }).runCycle();
        }),
      );
    }
    if (controller.cron === "7 * * * *") {
      ctx.waitUntil(runHardeningMaintenance(env.DB));
    }
  },
};
