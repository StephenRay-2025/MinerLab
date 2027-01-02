import type { DiscoveryCandidate } from "@memelab/contracts";

/**
 * OP-3 发现回退候选（纯函数 + 只读查询）：
 * 当发现上游全被封锁时，从已由 Actions 出口真实回推的 fresh Ticker 构造最小候选，
 * 打通「行情 -> 发现 -> 风险 -> 信号 -> 模拟下单」目标链；不臆造流动性或标的。
 */

export interface TickerCandidateRow {
  symbol: string;
  source: string;
  quote_volume: number | null;
}

/** 从交易对代码提取基础货币，仅做字符串拆分，不推断未知格式。 */
export function baseSymbolOf(symbol: string): string | null {
  const trimmed = symbol.trim().toUpperCase();
  if (!trimmed) return null;
  for (const sep of ["/", "-", ":"]) {
    const idx = trimmed.indexOf(sep);
    if (idx > 0) return trimmed.slice(0, idx);
  }
  return trimmed;
}

export function candidatesFromTickerRows(
  rows: readonly TickerCandidateRow[],
): DiscoveryCandidate[] {
  const seen = new Set<string>();
  const out: DiscoveryCandidate[] = [];
  for (const row of rows) {
    const key = `${row.source}:${row.symbol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = baseSymbolOf(row.symbol);
    if (!base) continue;
    const liquidity =
      row.quote_volume != null && Number.isFinite(row.quote_volume) && row.quote_volume > 0
        ? row.quote_volume
        : null;
    out.push({
      scope: "cex",
      symbol: base,
      name: null,
      mint: null,
      decimals: null,
      pool: {
        address: `${row.symbol.toUpperCase()}:USDT`,
        dex: row.source,
        program_id: null,
        quote_symbol: "USDT",
        liquidity_usd: liquidity,
      },
      source: row.source,
    });
  }
  return out;
}

/** 从真实 market_ticker 最近记录加载回退候选（按观测时间倒序，最多 80 行去重）。 */
export async function loadTickerFallbackCandidates(db: D1Database): Promise<DiscoveryCandidate[]> {
  const rows = await db
    .prepare(
      `SELECT symbol, source, quote_volume FROM (
         SELECT symbol, source, quote_volume, observed_at
         FROM market_ticker WHERE quality != 'invalid' AND last > 0
         ORDER BY observed_at DESC LIMIT 80
       ) GROUP BY symbol, source`,
    )
    .all<TickerCandidateRow>();
  return candidatesFromTickerRows(rows.results ?? []);
}
