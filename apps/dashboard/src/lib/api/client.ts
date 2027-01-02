import { createClient, createConfig } from "./generated/client";
import * as sdk from "./generated";
import type {
  ApplyKillSwitchResponses,
  GetHealthResponses,
  GetOverviewResponses,
  GetPaperTradingStatusResponses,
  GetPortfolioRiskStatusResponses,
  GetPortfolioResponses,
  GetSystemInfoResponses,
  GetSystemStatusResponses,
  GetTokenDetailResponses,
  ListMarketTickersResponses,
  ListRiskEvaluationsResponses,
  ListSignalsResponses,
  ListSourcesResponses,
  ListTokensResponses,
  ListTradesResponses,
  ReplayPaperOrderResponses,
  RunPaperCycleResponses,
  SubmitPaperOrderResponses,
  UpdateCorrelationGroupsResponses,
  UpdatePaperBaselineResponses,
  UpdatePortfolioRiskLimitsResponses,
} from "./generated/types.gen";
import { ApiError, offlineNotice, shouldRetry, unwrapEnvelope, type ApiEnvelope } from "./envelope";

/**
 * 类型化 API 客户端（v0.7.0 / ADR-0006）：
 * - 由 openapi.json 生成的 SDK 与类型提供契约，禁止手写重复类型；
 * - 统一信封解包、5xx 最多重试 3 次、4xx 不重试、fetch 失败离线提示。
 */

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

export const apiClient = createClient(createConfig({ baseUrl: BASE_URL }));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 从生成的响应契约中提取解包后的 payload 类型。 */
type Payload<R> = R extends { 200: { data: infer D } } ? D : never;

/** 通用调用包装：执行生成的 SDK 函数，解包信封，按需重试。 */
async function call<T>(
  fn: () => Promise<{ data?: unknown; error?: unknown; response?: Response }>,
  maxAttempts = 3,
): Promise<T> {
  let lastError: ApiError | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const result = await fn();
      const status = result.response?.status ?? 200;

      if (result.error && status === 0) {
        throw new ApiError("NETWORK_ERROR", offlineNotice(), 0, undefined);
      }
      const body = result.data as ApiEnvelope<T> | undefined;
      if (!body) {
        throw new ApiError("EMPTY_RESPONSE", "服务未返回数据。", status, undefined);
      }
      return unwrapEnvelope<T>(status, body);
    } catch (err) {
      lastError =
        err instanceof ApiError
          ? err
          : new ApiError(
              "CLIENT_ERROR",
              err instanceof Error ? err.message : "请求失败",
              0,
              undefined,
            );
      if (!shouldRetry(lastError.status)) throw lastError;
      if (attempt === maxAttempts - 1) break;
      await sleep(200 * 2 ** attempt);
    }
  }

  throw lastError ?? new ApiError("UNKNOWN", "请求失败", 0, undefined);
}

/** Dashboard 数据访问集合：返回类型由生成契约推导，不手写重复结构。 */
export const dashboardApi = {
  overview: () => call<Payload<GetOverviewResponses>>(() => sdk.getOverview({ client: apiClient })),
  tickers: () =>
    call<Payload<ListMarketTickersResponses>>(() => sdk.listMarketTickers({ client: apiClient })),
  tokens: () => call<Payload<ListTokensResponses>>(() => sdk.listTokens({ client: apiClient })),
  tokenDetail: (tokenId: string) =>
    call<Payload<GetTokenDetailResponses>>(() =>
      sdk.getTokenDetail({ client: apiClient, path: { tokenId } }),
    ),
  signals: () => call<Payload<ListSignalsResponses>>(() => sdk.listSignals({ client: apiClient })),
  portfolio: () =>
    call<Payload<GetPortfolioResponses>>(() => sdk.getPortfolio({ client: apiClient })),
  trades: () => call<Payload<ListTradesResponses>>(() => sdk.listTrades({ client: apiClient })),
  risk: () =>
    call<Payload<ListRiskEvaluationsResponses>>(() =>
      sdk.listRiskEvaluations({ client: apiClient }),
    ),
  systemInfo: () =>
    call<Payload<GetSystemInfoResponses>>(() => sdk.getSystemInfo({ client: apiClient })),
  systemStatus: () =>
    call<Payload<GetSystemStatusResponses>>(() => sdk.getSystemStatus({ client: apiClient })),
  sources: () => call<Payload<ListSourcesResponses>>(() => sdk.listSources({ client: apiClient })),
  health: () => call<Payload<GetHealthResponses>>(() => sdk.getHealth({ client: apiClient })),
  portfolioRisk: () =>
    call<Payload<GetPortfolioRiskStatusResponses>>(() =>
      sdk.getPortfolioRiskStatus({ client: apiClient }),
    ),
  applyKillSwitch: (body: { action: "ACTIVATE" | "RELEASE"; reason?: string; actor: string }) =>
    call<Payload<ApplyKillSwitchResponses>>(() => sdk.applyKillSwitch({ client: apiClient, body })),
  updateRiskLimits: (body: {
    limits: {
      maxOrderNotionalPct: number;
      maxDailyNotionalPct: number;
      maxTotalExposurePct: number;
      maxSingleTokenPct: number;
      maxCorrelatedGroupPct: number;
      maxPositions: number;
      maxDailyLossPct: number;
      takeProfitPct: number;
    };
    evidence: string;
    actor: string;
  }) =>
    call<Payload<UpdatePortfolioRiskLimitsResponses>>(() =>
      sdk.updatePortfolioRiskLimits({ client: apiClient, body }),
    ),
  updateCorrelationGroups: (body: {
    groups: Array<{ tokenId: string; groupId: string }>;
    evidence: string;
    actor: string;
  }) =>
    call<Payload<UpdateCorrelationGroupsResponses>>(() =>
      sdk.updateCorrelationGroups({ client: apiClient, body }),
    ),
  paperTradingStatus: () =>
    call<Payload<GetPaperTradingStatusResponses>>(() =>
      sdk.getPaperTradingStatus({ client: apiClient }),
    ),
  submitPaperOrder: (body: {
    clientOrderId: string;
    tokenId: string;
    scope: "cex" | "solana";
    side: "BUY" | "SELL";
    price: number;
    amount: number;
    strategyVersion: string;
    signalId?: string | null;
    orderBook?: Array<[number, number]>;
    quotePrice?: number;
    liquidityUsd?: number | null;
  }) =>
    call<Payload<SubmitPaperOrderResponses>>(() =>
      sdk.submitPaperOrder({ client: apiClient, body }),
    ),
  runPaperCycle: () =>
    call<Payload<RunPaperCycleResponses>>(() => sdk.runPaperCycle({ client: apiClient })),
  updatePaperBaseline: (body: {
    accountId: string;
    initialCash: number;
    feeMaker: number;
    feeTaker: number;
    feeFlat: number;
    slippageBps: number;
    evidence: string;
    actor: string;
  }) =>
    call<Payload<UpdatePaperBaselineResponses>>(() =>
      sdk.updatePaperBaseline({ client: apiClient, body }),
    ),
  replayPaperOrder: (orderId: string) =>
    call<Payload<ReplayPaperOrderResponses>>(() =>
      sdk.replayPaperOrder({ client: apiClient, path: { orderId } }),
    ),
};
