import {
  ENGINE_VERSION,
  type BacktestConfig,
  type BacktestMetrics,
  type BacktestReport,
  type BaselineComparison,
  type DataCoverageReport,
} from "@memelab/contracts";
import { METRIC_DEFINITIONS } from "./metrics";

/**
 * 报告生成与限制披露（B007）：完整记录数据覆盖、样本数、策略/引擎版本、
 * 指标口径与限制。明确不含 Alpha/Beta 字段。
 */

export const BASE_LIMITATIONS: readonly string[] = [
  "纯历史模拟：无真实下单、无 API Key、无链上广播，不代表实盘可执行结果。",
  "滑点为模型假设（config.slippage 与撮合冲击），不等同于真实市场冲击与深度变化。",
  "不实现 Alpha/Beta 归因（v0.8.0 明确不做，不杜撰归因指标）。",
  "无幸存者偏差消除保证：仅覆盖 D1 中已采集标的与区间，退市/下架标的可能缺失。",
  "盘口/池流动性由历史 K 线成交额与模型假设构造，非真实逐笔盘口回放。",
  "历史风险快照若未逐点存储，采用保守静态风险结论重建信号；须结合策略版本审计。",
];

export interface BuildReportInput {
  runId: string;
  generatedAt: number;
  config: BacktestConfig;
  coverage: DataCoverageReport;
  metrics: BacktestMetrics;
  baseline: BaselineComparison;
  extraLimitations?: readonly string[];
}

export function buildBacktestReport(input: BuildReportInput): BacktestReport {
  return {
    runId: input.runId,
    generatedAt: input.generatedAt,
    engineVersion: ENGINE_VERSION,
    strategyVersion: input.config.strategyVersion,
    config: input.config,
    coverage: input.coverage,
    sampleCount: input.coverage.candleCount,
    metrics: input.metrics,
    baseline: input.baseline,
    metricDefinitions: { ...METRIC_DEFINITIONS },
    limitations: [
      ...BASE_LIMITATIONS,
      ...input.coverage.limitations,
      ...(input.extraLimitations ?? []),
    ],
  };
}
