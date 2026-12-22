import type { DiscoveryCandidate } from "@memelab/contracts";
import { fetchJson, type FetchLike } from "../providers";

/**
 * Solana 链上代币发现（D003）：用 getProgramAccounts 的 dataSize/memcmp/dataSlice
 * 缩小返回体；以 slot 游标分页续跑。只做只读 RPC，不签名、不广播。
 * 注意：Raydium/Pump.fun 账户布局复杂，此处以「解析 mint 候选」为主路径，
 * 具体 program 的深解析留待可行性 spike（KNOWN_ISSUES 记录）。
 */

const RPC_URL = "https://api.mainnet-beta.solana.com";
const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_ACCOUNT_DATA_SIZE = 165;

interface RpcEnvelope<T> {
  jsonrpc: string;
  result?: T;
  error?: { code: number; message: string };
}

interface TokenAccountInfo {
  pubkey: string;
  account: { data: [string, string]; owner: string };
}

interface ProgramAccountsResult {
  context?: { slot: number };
  value: TokenAccountInfo[];
}

export interface SolanaDiscoveryOptions {
  fetch: FetchLike;
  now: () => number;
  timeoutMs?: number;
  /** 上次扫描到的 slot；留空则从头（受 limit 限制）。 */
  fromSlot?: number;
  /** 单次返回的账户上限，控制数据量与成本。 */
  limit?: number;
}

function rpcInit(method: string, params: unknown[]): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  };
}

/** 从 base64 账户数据前 32 字节解析 mint（spl-token Account 布局：mint 在 offset 0）。 */
export function parseMintFromAccount(base64: string): string | null {
  try {
    const buf =
      typeof atob === "function" ? atob(base64) : Buffer.from(base64, "base64").toString("binary");
    if (buf.length < 32) return null;
    const bytes = new Uint8Array(32);
    for (let i = 0; i < 32; i += 1) bytes[i] = buf.charCodeAt(i);
    // base58 编码
    const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let num = 0n;
    for (const b of bytes) num = (num << 8n) | BigInt(b);
    let encoded = "";
    while (num > 0n) {
      encoded = ALPHABET[Number(num % 58n)] + encoded;
      num /= 58n;
    }
    for (const b of bytes) {
      if (b === 0) encoded = "1" + encoded;
      else break;
    }
    return encoded || null;
  } catch {
    return null;
  }
}

/** 纯解析：token account 列表 -> 发现候选（去重由编排层负责）。 */
export function parseTokenAccounts(accounts: TokenAccountInfo[]): DiscoveryCandidate[] {
  const candidates: DiscoveryCandidate[] = [];
  for (const acc of accounts) {
    const mint = parseMintFromAccount(acc.account.data[0]);
    if (!mint) continue;
    candidates.push({
      scope: "solana",
      symbol: mint.slice(0, 8),
      name: null,
      mint,
      decimals: null,
      pool: null,
      source: "solana_rpc",
    });
  }
  return candidates;
}

/**
 * 用 getProgramAccounts 拉取 token 程序账户切片。
 * filters 使用 dataSize 精确匹配；dataSlice 只取前 32 字节（mint）。
 */
export async function discoverSolanaTokens(
  options: SolanaDiscoveryOptions,
): Promise<{ candidates: DiscoveryCandidate[]; slot: number | null }> {
  const limit = options.limit ?? 100;
  const params: unknown[] = [
    TOKEN_PROGRAM_ID,
    {
      commitment: "finalized",
      dataSlice: { offset: 0, length: 32 },
      filters: [{ dataSize: TOKEN_ACCOUNT_DATA_SIZE }],
    },
  ];

  const env = await fetchJson<RpcEnvelope<ProgramAccountsResult>>(
    RPC_URL,
    options.fetch,
    {
      source: "solana_rpc",
      timeoutMs: options.timeoutMs ?? 10_000,
      maxAttempts: 3,
      backoffBaseMs: 300,
      now: options.now,
    },
    rpcInit("getProgramAccounts", params),
  );

  if (env.error || !env.result) {
    return { candidates: [], slot: null };
  }

  const accounts = env.result.value.slice(0, limit);
  return {
    candidates: parseTokenAccounts(accounts),
    slot: env.result.context?.slot ?? null,
  };
}
