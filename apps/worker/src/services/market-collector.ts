import {
  SOURCE_ASSET_CLASS,
  type AssetClass,
  type SourceId,
  type Ticker,
} from "@memelab/contracts";
import {
  getProvider,
  type FetchLike,
  type ProviderError,
  type ProviderRequest,
  RateLimiter,
  toProviderError,
  type RateLimitState,
} from "../providers";
import { insertProviderCall, insertTicker, updateSourceHealth } from "../repositories/market-data";

/** 每个源要采集的 symbol；CEX 用交易对，聚合源用地址，RPC 用 mint。 */
export interface CollectionTarget {
  source: SourceId;
  symbol: string;
  /** 多资产类别；缺省时按源注册表 SOURCE_ASSET_CLASS 推导。 */
  assetClass?: AssetClass;
}

export interface CollectorOptions {
  db: D1Database;
  fetch: FetchLike;
  now: () => number;
  targets: CollectionTarget[];
  timeoutMs?: number;
  /** 限流状态注入（每次执行可传入持久化的状态），测试与 Cron 复用。 */
  rateStates?: Partial<Record<SourceId, RateLimitState>>;
  /** 仅采集 quality 为 fresh/stale 的行情；invalid 不落库。 */
  skipInvalid?: boolean;
}

export interface CollectionResult {
  source: SourceId;
  symbol: string;
  ok: boolean;
  ticker: Ticker | null;
  errorCode: string | null;
  durationMs: number;
}

/**
 * 采集编排（v0.2.0 / ADR-0001）：
 * - 逐源做限流判断（fail-fast），调用 Provider，写行情与调用日志，升级 source_status。
 * - 单个源失败不影响其他源；错误码脱敏，不写堆栈/请求体。
 * - 不依赖 Hono Context，可在 Cron 与测试中直接调用。
 */
export async function collectTickers(options: CollectorOptions): Promise<CollectionResult[]> {
  const { db, fetch: fetchImpl, now, targets } = options;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const skipInvalid = options.skipInvalid ?? true;
  const rateStates: Partial<Record<SourceId, RateLimitState>> = options.rateStates ?? {};
  const results: CollectionResult[] = [];

  for (const target of targets) {
    const assetClass = target.assetClass ?? SOURCE_ASSET_CLASS[target.source];
    const provider = getProvider(target.source);
    const limiter = new RateLimiter(provider.describe, { now });
    const startedAt = now();
    // 墙钟单独计量：now() 用于可注入的时间语义（测试确定性），耗时必须反映真实经过时间。
    const wallStart = Date.now();
    const cost = provider.describe.cost.ticker;

    let ticker: Ticker | null = null;
    let ok = false;
    let errorCode: string | null = null;

    try {
      const state = rateStates[target.source] ?? { windowStart: startedAt, cost: 0 };
      const nextState = limiter.check(state, cost);
      rateStates[target.source] = nextState;

      const req: ProviderRequest = {
        fetch: fetchImpl,
        now,
        timeoutMs,
      };
      const fetched = await provider.fetchTicker({ ...req, symbol: target.symbol });
      if (skipInvalid && fetched.quality === "invalid") {
        errorCode = "INVALID_QUALITY";
      } else {
        ticker = { ...fetched, assetClass: fetched.assetClass ?? assetClass };
        ok = true;
        await insertTicker(db, ticker, startedAt);
      }
    } catch (err) {
      const pe = toProviderError(err, target.source) as ProviderError;
      errorCode = pe.code;
    }

    const finishedAt = now();
    const durationMs = Date.now() - wallStart;
    await insertProviderCall(db, {
      id: crypto.randomUUID(),
      source: target.source,
      assetClass,
      method: "fetchTicker",
      symbol: target.symbol,
      cost,
      status: ok ? "success" : "failed",
      errorCode,
      durationMs,
      observedAt: finishedAt,
    });
    await updateSourceHealth(db, target.source, ok, errorCode, finishedAt);

    results.push({
      source: target.source,
      symbol: target.symbol,
      ok,
      ticker,
      errorCode,
      durationMs,
    });
  }

  return results;
}
