import type { RiskInput } from "@memelab/contracts";
import { fetchJson, type FetchLike } from "../providers";

/**
 * Solana 风险项采集（R002）：Mint/Freeze Authority、Supply、持仓集中度、流动性。
 * 解析为规整 observations；无法获取的项不写入，由评分引擎保守化（不推断为 PASS）。
 */

const RPC_URL = "https://api.mainnet-beta.solana.com";

interface RpcEnvelope<T> {
  jsonrpc: string;
  result?: T;
  error?: { code: number; message: string };
}

interface MintAuthorityResult {
  value: {
    mintAuthority: string | null;
    freezeAuthority: string | null;
    supply: string;
    decimals: number;
  } | null;
}

interface LargestAccountsResult {
  value: Array<{
    address: string;
    amount: number;
    decimals: number;
    uiAmount: number | null;
  }> | null;
}

export interface SolanaRiskContext {
  mint: string;
  liquidityUsd?: number | null;
  observedAt: number;
}

function rpcInit(method: string, params: unknown[]): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  };
}

/**
 * 纯解析：把 getMint + getTokenLargestAccounts 原始结果映射为 observations。
 * authority 为 null 表示已撤销（安全）；非 null 表示活跃（危险）；undefined 表示未获取（保守化）。
 */
export function parseSolanaRisk(
  mintInfo: RpcEnvelope<MintAuthorityResult> | null,
  largest: RpcEnvelope<LargestAccountsResult> | null,
  ctx: SolanaRiskContext,
): RiskInput {
  const observations: RiskInput["observations"] = {};

  const value = mintInfo?.result?.value;
  if (value) {
    observations.mint_authority_active = value.mintAuthority != null;
    observations.freeze_authority_active = value.freezeAuthority != null;
    observations.supply = Number(value.supply) / 10 ** value.decimals;
  }

  if (largest?.result?.value && Array.isArray(largest.result.value)) {
    const accounts = largest.result.value;
    const supply = typeof observations.supply === "number" ? observations.supply : null;
    if (supply && supply > 0) {
      const top10 = accounts
        .slice(0, 10)
        .reduce((sum, a) => sum + (a.uiAmount ?? a.amount / 10 ** a.decimals), 0);
      observations.top10_concentration = top10 / supply;
    }
  }

  // 流动性来自上游池数据（v0.3.0），缺失则不写入 -> 引擎保守化。
  if (ctx.liquidityUsd != null && Number.isFinite(ctx.liquidityUsd)) {
    observations.liquidity_usd = ctx.liquidityUsd;
  }

  return {
    tokenId: `solana:${ctx.mint}`,
    scope: "solana",
    observations,
    observedAt: ctx.observedAt,
  };
}

export async function collectSolanaRisk(
  fetchImpl: FetchLike,
  ctx: SolanaRiskContext,
  timeoutMs = 10_000,
): Promise<RiskInput> {
  const http = {
    source: "solana_rpc",
    timeoutMs,
    maxAttempts: 3,
    backoffBaseMs: 300,
    now: () => ctx.observedAt,
  };

  let mintInfo: RpcEnvelope<MintAuthorityResult> | null = null;
  let largest: RpcEnvelope<LargestAccountsResult> | null = null;
  try {
    mintInfo = await fetchJson<RpcEnvelope<MintAuthorityResult>>(
      RPC_URL,
      fetchImpl,
      http,
      rpcInit("getMint", [ctx.mint, { commitment: "finalized" }]),
    );
  } catch {
    mintInfo = null;
  }
  try {
    largest = await fetchJson<RpcEnvelope<LargestAccountsResult>>(
      RPC_URL,
      fetchImpl,
      http,
      rpcInit("getTokenLargestAccounts", [ctx.mint, { commitment: "finalized" }]),
    );
  } catch {
    largest = null;
  }

  return parseSolanaRisk(mintInfo, largest, ctx);
}
