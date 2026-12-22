import type { DataCoverageReport, OHLCV } from "@memelab/contracts";

/**
 * 数据覆盖分析（B001 纯函数）：检测缺口、样本不足与实际时间范围。
 * 纯函数，无 I/O，可独立单测；输入 K 线按时间戳升序整理。
 */

const MIN_SAMPLE_CANDLES = 30;

/** 解析周期字符串：1m/5m/15m/1h/4h/1d 或毫秒数字字符串。 */
export function parseIntervalMs(interval: string): number {
  const match = /^(\d+)([mhd])$/i.exec(interval.trim());
  if (match) {
    const n = Number(match[1]);
    const unit = match[2].toLowerCase();
    const multiplier = unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
    return n * multiplier;
  }
  const numeric = Number(interval);
  if (Number.isFinite(numeric) && numeric > 0) return Math.round(numeric);
  throw new Error(`Unsupported backtest interval: ${interval}`);
}

/** 按时间戳升序整理并去重（重复 ts 保留最后一条）。 */
export function sortCandles(candles: readonly OHLCV[]): OHLCV[] {
  const byTs = new Map<number, OHLCV>();
  for (const candle of candles) {
    byTs.set(candle[0], [candle[0], candle[1], candle[2], candle[3], candle[4], candle[5]]);
  }
  return [...byTs.values()].sort((a, b) => a[0] - b[0]);
}

export interface CoverageOptions {
  /** 期望周期（毫秒）；默认从 interval 字符串解析。 */
  intervalMs?: number;
  /** 最小样本根数；默认 30。 */
  minCandles?: number;
  /** 启动期裁剪根数，用于提示有效样本不足。 */
  startupCandleCount?: number;
}

export function analyzeDataCoverage(
  candles: readonly OHLCV[],
  interval: string | number,
  options: CoverageOptions = {},
): DataCoverageReport {
  const expectedIntervalMs =
    options.intervalMs ?? (typeof interval === "number" ? interval : parseIntervalMs(interval));
  const minCandles = options.minCandles ?? MIN_SAMPLE_CANDLES;
  const ordered = sortCandles(candles);
  const candleCount = ordered.length;
  const startTs = candleCount > 0 ? ordered[0][0] : null;
  const endTs = candleCount > 0 ? ordered[candleCount - 1][0] : null;

  const gaps: DataCoverageReport["gaps"] = [];
  for (let i = 1; i < ordered.length; i++) {
    const delta = ordered[i][0] - ordered[i - 1][0];
    if (delta > expectedIntervalMs) {
      gaps.push({
        fromTs: ordered[i - 1][0],
        toTs: ordered[i][0],
        missingCandles: Math.max(0, Math.round(delta / expectedIntervalMs) - 1),
      });
    }
  }

  const limitations: string[] = [];
  if (candleCount === 0) {
    limitations.push("指定时间范围内无历史 K 线数据，无法产生有效回测样本。");
  }
  if (gaps.length > 0) {
    const missing = gaps.reduce((sum, g) => sum + g.missingCandles, 0);
    limitations.push(
      `检测到 ${gaps.length} 处时间缺口，估算缺失 ${missing} 根 K 线；缺口区间无成交模拟。`,
    );
  }
  if (candleCount > 0 && candleCount < minCandles) {
    limitations.push(
      `样本不足：仅 ${candleCount} 根 K 线（建议至少 ${minCandles} 根），指标统计稳定性有限。`,
    );
  }
  const effective = candleCount - (options.startupCandleCount ?? 0) - 1; // shift(1) 至少再需 1 根成交
  if (candleCount > 0 && effective <= 0) {
    limitations.push(
      `启动期裁剪（startupCandleCount=${options.startupCandleCount ?? 0}）后无可用成交 K 线。`,
    );
  }

  return { candleCount, startTs, endTs, expectedIntervalMs, gaps, limitations };
}
