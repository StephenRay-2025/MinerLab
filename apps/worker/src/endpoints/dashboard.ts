import { OpenAPIRoute } from "chanfana";
import { z } from "zod";
import { ok, okContent } from "../middleware/response";
import {
  getAccountById,
  getOverviewStats,
  getTokenDetail,
  listLatestTickers,
  listOrders,
  listRiskEvaluations,
  listSignals,
  listTokens,
} from "../repositories/dashboard";
import type { HandleArgs } from "../types";

const tickerRow = z.object({
  symbol: z.string(),
  source: z.string(),
  last: z.number(),
  timestamp: z.number().int(),
  quality: z.string(),
  observed_at: z.number().int(),
});

const tokenSchema = z.object({
  token_id: z.string(),
  scope: z.enum(["cex", "solana"]),
  symbol: z.string(),
  name: z.string().nullable(),
  mint: z.string().nullable(),
  decimals: z.number().int().nullable(),
  source: z.string(),
  provenance: z.enum(["live", "backfill"]),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]),
  first_seen_at: z.number().int(),
  last_seen_at: z.number().int(),
  metadata_json: z.string().nullable(),
});

const poolSchema = z.object({
  pool_id: z.string(),
  scope: z.enum(["cex", "solana"]),
  address: z.string(),
  dex: z.string(),
  program_id: z.string().nullable(),
  base_token_id: z.string(),
  quote_token_id: z.string(),
  liquidity_usd: z.number().nullable(),
  source: z.string(),
  provenance: z.enum(["live", "backfill"]),
  status: z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"]),
  first_seen_at: z.number().int(),
  last_seen_at: z.number().int(),
  metadata_json: z.string().nullable(),
});

const signalSchema = z.object({
  signalId: z.string(),
  tokenId: z.string(),
  scope: z.enum(["cex", "solana"]),
  action: z.enum(["BUY", "SELL"]),
  direction: z.enum(["long", "short"]),
  tag: z.string(),
  dedupeKey: z.string(),
  ringScore: z.number(),
  confidence: z.number(),
  snapshotId: z.string(),
  strategyVersion: z.string(),
  createdAt: z.number().int(),
});

const orderSchema = z.object({
  orderId: z.string(),
  clientOrderId: z.string(),
  accountId: z.string(),
  tokenId: z.string(),
  scope: z.enum(["cex", "solana"]),
  side: z.enum(["BUY", "SELL"]),
  status: z.enum([
    "PENDING_CREATE",
    "OPEN",
    "PARTIALLY_FILLED",
    "FILLED",
    "CANCELED",
    "FAILED",
    "PENDING_CANCEL",
  ]),
  price: z.number(),
  amount: z.number(),
  filled: z.number(),
  fee: z.number(),
  strategyVersion: z.string(),
  signalId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
});

const riskEvaluationSchema = z.object({
  tokenId: z.string(),
  scope: z.enum(["cex", "solana"]),
  verdict: z.enum(["PASS", "WARNING", "REJECT", "UNKNOWN"]),
  score: z.number().int(),
  ruleVersion: z.string(),
  evidence: z.array(z.unknown()),
  notChecked: z.array(z.string()),
  evaluatedAt: z.number().int(),
});

const accountSchema = z.object({
  accountId: z.string(),
  baseCurrency: z.string(),
  cash: z.number(),
  lockedCash: z.number(),
  realizedPnl: z.number(),
  updatedAt: z.number().int(),
});

/** GET /api/v1/overview — 真实数据统计。 */
export class OverviewEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Real data overview counts",
    operationId: "getOverview",
    responses: {
      "200": {
        description: "Overview counts from D1",
        ...okContent(
          z.object({
            tickers: z.number().int(),
            tokens: z.number().int(),
            pools: z.number().int(),
            signals: z.number().int(),
            orders: z.number().int(),
            riskEvaluations: z.number().int(),
          }),
        ),
      },
    },
  };
  async handle(c: HandleArgs[0]) {
    return ok(c, await getOverviewStats(c.env.DB));
  }
}

/** GET /api/v1/markets/tickers — 最新行情。 */
export class MarketTickersEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Latest tickers",
    operationId: "listMarketTickers",
    responses: {
      "200": { description: "Latest tickers", ...okContent(z.array(tickerRow)) },
    },
  };
  async handle(c: HandleArgs[0]) {
    return ok(c, await listLatestTickers(c.env.DB));
  }
}

/** GET /api/v1/tokens — 发现的代币。 */
export class TokensEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Discovered tokens",
    operationId: "listTokens",
    responses: {
      "200": { description: "Tokens", ...okContent(z.array(tokenSchema)) },
    },
  };
  async handle(c: HandleArgs[0]) {
    return ok(c, await listTokens(c.env.DB));
  }
}

/** GET /api/v1/tokens/:tokenId — 代币详情（含池与风险）。 */
export class TokenDetailEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Token detail with pools and risk",
    operationId: "getTokenDetail",
    request: { params: z.object({ tokenId: z.string() }) },
    responses: {
      "200": {
        description: "Token detail",
        ...okContent(
          z.object({
            token: tokenSchema,
            pools: z.array(poolSchema),
            risk: z.array(riskEvaluationSchema),
          }),
        ),
      },
    },
  };
  async handle(c: HandleArgs[0]) {
    const { params } = await this.getValidatedData<typeof this.schema>();
    const tokenId = params.tokenId;
    const detail = await getTokenDetail(c.env.DB, tokenId);
    if (!detail) {
      return ok(c, { token: null, pools: [], risk: [] });
    }
    const risks = (await listRiskEvaluations(c.env.DB, 50)).filter((r) => r.tokenId === tokenId);
    return ok(c, { token: detail.token, pools: detail.pools, risk: risks });
  }
}

/** GET /api/v1/signals — 信号列表。 */
export class SignalsEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Generated signals",
    operationId: "listSignals",
    responses: {
      "200": { description: "Signals", ...okContent(z.array(signalSchema)) },
    },
  };
  async handle(c: HandleArgs[0]) {
    return ok(c, await listSignals(c.env.DB));
  }
}

/** GET /api/v1/portfolio — 模拟账户（无账户返回 null）。 */
export class PortfolioEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Simulation account snapshot",
    operationId: "getPortfolio",
    responses: {
      "200": { description: "Account or null", ...okContent(accountSchema.nullable()) },
    },
  };
  async handle(c: HandleArgs[0]) {
    const accountId = c.req.query("accountId") ?? "memelab-sim-main";
    return ok(c, await getAccountById(c.env.DB, accountId));
  }
}

/** GET /api/v1/trades — 模拟订单历史。 */
export class TradesEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Simulated orders",
    operationId: "listTrades",
    responses: {
      "200": { description: "Orders", ...okContent(z.array(orderSchema)) },
    },
  };
  async handle(c: HandleArgs[0]) {
    return ok(c, await listOrders(c.env.DB));
  }
}

/** GET /api/v1/risk/evaluations — 风险结论。 */
export class RiskEndpoint extends OpenAPIRoute<HandleArgs> {
  schema = {
    tags: ["Dashboard"],
    summary: "Risk evaluations",
    operationId: "listRiskEvaluations",
    responses: {
      "200": { description: "Risk evaluations", ...okContent(z.array(riskEvaluationSchema)) },
    },
  };
  async handle(c: HandleArgs[0]) {
    return ok(c, await listRiskEvaluations(c.env.DB));
  }
}
