import {
  type BacktestConfig,
  type BacktestMetrics,
  type OHLCV,
  type RollingValidationResult,
  type ValidationWindow,
} from "@memelab/contracts";
import { runBacktest, type BacktestEngineOptions } from "./backtest-engine";
import { sortCandles } from "./coverage";

/**
 * 时间切分与滚动验证（B006）：默认前 70% / 后 30% in-sample/out-of-sample，
 * 以及 walk-forward 滚动窗口。每段独立调用 runBacktest，保证训练段指标
 * 不使用测试段数据、段间不传递挂起信号（无未来数据泄漏）。
 */

export interface TimeSplit {
  inSample: OHLCV[];
  outOfSample: OHLCV[];
  splitIndex: number;
  inSampleStartTs: number | null;
  inSampleEndTs: number | null;
  outOfSampleStartTs: number | null;
  outOfSampleEndTs: number | null;
}

export function splitInSampleOutOfSample(
  candles: readonly OHLCV[],
  inSampleRatio = 0.7,
): TimeSplit {
  const ordered = sortCandles(candles);
  const n = ordered.length;
  const splitIndex = n >= 2 ? Math.min(n - 1, Math.max(1, Math.floor(n * inSampleRatio))) : 0;
  const inSample = ordered.slice(0, splitIndex);
  const outOfSample = ordered.slice(splitIndex);
  return {
    inSample,
    outOfSample,
    splitIndex,
    inSampleStartTs: inSample[0]?.[0] ?? null,
    inSampleEndTs: inSample[inSample.length - 1]?.[0] ?? null,
    outOfSampleStartTs: outOfSample[0]?.[0] ?? null,
    outOfSampleEndTs: outOfSample[outOfSample.length - 1]?.[0] ?? null,
  };
}

export interface ValidationOptions extends BacktestEngineOptions {
  inSampleRatio?: number;
  /** walk-forward 窗口数；默认 3。 */
  windowCount?: number;
  /** 每个训练窗口最小 K 线数；默认 startupCandleCount + 10。 */
  minTrainCandles?: number;
}

export interface RollingValidationOutput {
  split: TimeSplit;
  result: RollingValidationResult;
}

function metricsOnSlice(
  config: BacktestConfig,
  slice: readonly OHLCV[],
  options: ValidationOptions,
): BacktestMetrics {
  if (slice.length === 0) {
    return runBacktest(config, [], options).metrics;
  }
  return runBacktest(
    {
      ...config,
      startTs: slice[0][0],
      endTs: slice[slice.length - 1][0],
    },
    slice,
    options,
  ).metrics;
}

export function runRollingValidation(
  config: BacktestConfig,
  candles: readonly OHLCV[],
  options: ValidationOptions = {},
): RollingValidationOutput {
  const ordered = sortCandles(candles);
  const ratio = options.inSampleRatio ?? 0.7;
  const split = splitInSampleOutOfSample(ordered, ratio);
  const inSample = metricsOnSlice(config, split.inSample, options);
  const outOfSample = metricsOnSlice(config, split.outOfSample, options);

  const windowCount = Math.max(1, options.windowCount ?? 3);
  const minTrain = options.minTrainCandles ?? config.startupCandleCount + 10;
  const windows: ValidationWindow[] = [];
  if (ordered.length >= 2) {
    const segmentLen = Math.floor(ordered.length / windowCount);
    for (let w = 0; w < windowCount; w++) {
      const segStart = w * segmentLen;
      const segEnd = w === windowCount - 1 ? ordered.length : (w + 1) * segmentLen;
      const segment = ordered.slice(segStart, segEnd);
      const trainLen = Math.floor(segment.length * ratio);
      if (segment.length < 2 || trainLen < minTrain || trainLen >= segment.length) continue;
      const train = segment.slice(0, trainLen);
      const test = segment.slice(trainLen);
      windows.push({
        windowIndex: w,
        trainStartTs: train[0][0],
        trainEndTs: train[train.length - 1][0],
        testStartTs: test[0][0],
        testEndTs: test[test.length - 1][0],
        trainMetrics: metricsOnSlice(config, train, options),
        testMetrics: metricsOnSlice(config, test, options),
      });
    }
  }

  const splitOrdered =
    split.inSampleEndTs == null || split.outOfSampleStartTs == null
      ? true
      : split.inSampleEndTs < split.outOfSampleStartTs;
  const windowsOrdered = windows.every(
    (win) => win.trainStartTs < win.trainEndTs && win.trainEndTs < win.testStartTs,
  );
  const noLeakage = splitOrdered && windowsOrdered;

  return {
    split,
    result: {
      inSampleRatio: ratio,
      splitIndex: split.splitIndex,
      inSample,
      outOfSample,
      windows,
      noLeakage,
      notes: [
        "训练段与测试段按时间戳严格切分；每段独立运行 shift(1) 引擎，训练段指标仅使用训练段 K 线。",
        "段间不传递挂起信号，避免切分边界的信号泄漏。",
        "滚动窗口每段内部按相同比例切分训练/测试，窗口之间按时间顺序推进。",
      ],
    },
  };
}
