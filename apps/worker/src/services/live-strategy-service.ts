import type { AssetClass, Signal, SourceId, StrategyId } from "@memelab/contracts";
import { listTickerHistory } from "../repositories/paper-trading";
import { insertSignal, insertSignalOutcome } from "../repositories/signals";
import { getSourceHealthSummary } from "../repositories/market-data";
import { buildLiveCandles } from "../trading/paper-execution";
import { runStrategiesParallel } from "../strategy/registry";

/**
 * G2 三策略实时信号接入（ENG-2）：
 * 从真实历史 Ticker 构造只读 OHLCV 序列，并行运行注册表三策略，
 * 将确定性决策落 signal 表，供模拟盘执行器消费；无真实下单副作用。
 */

export const LIVE_STRATEGY_IDS: readonly StrategyId[] = [
  "ring_score",
  "momentum_breakout",
  "mean_reversion",
];
export const LIVE_MIN_CANDLES = 25;
export const LIVE_TARGET_LIMIT = 5;

export interface LiveTarget {
  tokenId: string;
  symbol: string;
  source: SourceId;
  assetClass: AssetClass;
  scope: "cex" | "solana";
}

export interface LiveStrategySummary {
  evaluated: number;
  skipped: Array<{ symbol: string; reason: string }>;
  decisions: Array<{ strategyId: StrategyId; version: string; symbol: string; action: string }>;
  signals: Signal[];
}

interface TargetRow {
  symbol: string;
  source: SourceId;
  asset_class: AssetClass;
}

/** 从最近真实行情中选出最多 5 个目标（按最新观测时间倒序）。 */
export async function selectLiveTargets(
  db: D1Database,
  limit = LIVE_TARGET_LIMIT,
): Promise<LiveTarget[]> {
  const rows = await db
    .prepare(
      `SELECT symbol, source, asset_class, MAX(observed_at) AS latest
       FROM market_ticker WHERE quality != 'invalid' AND last > 0
       GROUP BY symbol, source, asset_class
       ORDER BY latest DESC LIMIT ?`,
    )
    .bind(limit)
    .all<TargetRow & { latest: number }>();
  return (rows.results ?? []).map((r) => ({
    tokenId: `${r.source}:${r.symbol}`,
    symbol: r.symbol,
    source: r.source,
    assetClass: r.asset_class as AssetClass,
    scope: r.source === "solana_rpc" ? "solana" : "cex",
  }));
}

/** 执行一轮三策略实时决策并落信号（幂等键按分钟去重）。 */
export async function runLiveStrategies(
  db: D1Database,
  now: number,
  targets?: readonly LiveTarget[],
): Promise<LiveStrategySummary> {
  const selected = targets ?? (await selectLiveTargets(db));
  const chain = await getSourceHealthSummary(db);
  const riskVerdict = chain.healthy > 0 ? "PASS" : "REJECT";
  const minute = Math.floor(now / 60_000);
  const snapshotId = `live-${now}`;
  const summary: LiveStrategySummary = { evaluated: 0, skipped: [], decisions: [], signals: [] };

  for (const target of selected) {
    const tickers = await listTickerHistory(db, target.symbol, target.source, 40);
    const candles = buildLiveCandles(tickers, 40);
    if (candles.length < LIVE_MIN_CANDLES) {
      summary.skipped.push({
        symbol: target.symbol,
        reason: `INSUFFICIENT_HISTORY(${candles.length}/${LIVE_MIN_CANDLES})`,
      });
      continue;
    }
    summary.evaluated += 1;
    const decisions = runStrategiesParallel(
      {
        candles,
        index: candles.length - 1,
        symbol: target.symbol,
        assetClass: target.assetClass,
        riskVerdict,
      },
      LIVE_STRATEGY_IDS,
    );
    const last = tickers[tickers.length - 1];
    for (const d of decisions) {
      const version = `${d.strategyId}@${d.version}`;
      summary.decisions.push({
        strategyId: d.strategyId,
        version,
        symbol: target.symbol,
        action: d.action ?? "HOLD",
      });
      if (!d.action) continue;
      if (riskVerdict === "REJECT" && d.action === "BUY") continue;
      const signal: Signal = {
        signalId: crypto.randomUUID(),
        tokenId: target.tokenId,
        scope: target.scope,
        action: d.action,
        direction: d.action === "BUY" ? "long" : "short",
        tag: "live-strategy",
        dedupeKey: `live:${d.strategyId}:${target.tokenId}:${minute}`,
        ringScore: Number((d.confidence * 100).toFixed(4)),
        confidence: d.confidence,
        snapshotId,
        strategyVersion: version,
        createdAt: now,
      };
      if (await insertSignal(db, signal)) {
        await insertSignalOutcome(db, {
          signalId: signal.signalId,
          observedAt: now,
          priceAtSignal: last?.last ?? null,
          priceAfter: null,
          note: `Live strategy decision: ${d.explanation.summary}`.slice(0, 500),
        });
        summary.signals.push(signal);
      }
    }
  }
  return summary;
}
