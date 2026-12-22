import {
  backtestConfigSchema,
  type BacktestConfig,
  type BacktestRunSummary,
} from "@memelab/contracts";
import {
  runBacktest,
  type BacktestEngineOptions,
  type BacktestRunResult,
} from "../backtest/backtest-engine";
import { analyzeDataCoverage } from "../backtest/coverage";
import {
  getBacktestReport,
  getBacktestRun,
  insertBacktestReport,
  insertBacktestRun,
  insertBacktestTrades,
  insertEquityCurve,
  loadHistoricalCandles,
  loadHistoricalRiskVerdicts,
} from "../repositories/backtest";

/**
 * 回测服务编排（B001-B008）：加载历史行情 -> 覆盖检查 -> 运行纯函数引擎 ->
 * 落库 run/trade/equity/report。所有数据来自 D1，无外部网络调用、无真实交易。
 */

export interface BacktestServiceOptions {
  db: D1Database;
  now: () => number;
  /** 透传引擎选项（策略权重、风险限制、流动性、成交价等）。 */
  engineOptions?: BacktestEngineOptions;
  /** 指定 runId；未指定时按配置生成确定性 runId。 */
  runId?: string;
}

export async function executeBacktest(
  configInput: BacktestConfig,
  options: BacktestServiceOptions,
): Promise<BacktestRunResult> {
  const config = backtestConfigSchema.parse(configInput);
  const candles = await loadHistoricalCandles(options.db, config);
  const coverage = analyzeDataCoverage(candles, config.interval, {
    startupCandleCount: config.startupCandleCount,
  });

  let engineOptions = options.engineOptions ?? {};
  if (!engineOptions.riskVerdictAt && engineOptions.riskVerdict == null) {
    const verdicts = await loadHistoricalRiskVerdicts(options.db, {
      tokenId: config.symbol,
      scope: config.scope,
      startTs: config.startTs,
      endTs: config.endTs,
    });
    if (verdicts.length > 0) {
      engineOptions = {
        ...engineOptions,
        riskVerdictAt: (ts: number) => {
          let verdict = verdicts[0].verdict;
          for (const v of verdicts) {
            if (v.ts > ts) break;
            verdict = v.verdict;
          }
          return verdict;
        },
      };
    }
  }

  const result = runBacktest(config, candles, {
    ...engineOptions,
    runId: options.runId,
    // 不传 generatedAt：报告 JSON 完全由输入决定，保证可重复性。
  });

  const now = options.now();
  const summary: BacktestRunSummary = {
    run_id: result.runId,
    symbol: config.symbol,
    source: config.source,
    scope: config.scope,
    interval: config.interval,
    start_ts: config.startTs,
    end_ts: config.endTs,
    strategy_version: result.report.strategyVersion,
    engine_version: result.engineVersion,
    status: "COMPLETED",
    config_json: JSON.stringify(config),
    candle_count: coverage.candleCount,
    created_at: now,
    completed_at: now,
  };

  await insertBacktestRun(options.db, summary);
  await insertBacktestTrades(options.db, result.trades);
  await insertEquityCurve(options.db, result.runId, result.equityCurve);
  await insertBacktestReport(options.db, result.report, now);

  return result;
}

export async function getBacktestRunDetail(
  db: D1Database,
  runId: string,
): Promise<{
  run: BacktestRunSummary | null;
  report: Awaited<ReturnType<typeof getBacktestReport>>;
}> {
  const run = await getBacktestRun(db, runId);
  const report = await getBacktestReport(db, runId);
  return { run, report };
}
