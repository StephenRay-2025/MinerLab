/**
 * #82 跨资产标准化回测执行脚本（ADR-0012）：
 * 从四个资产类别的公共只读历史 K 线接口拉取真实日线（按 Actions 出口可达性顺序回退），
 * 对齐共同时间窗口，用策略注册表（#81）的 3 种策略 × 4 类资产执行 12 组标准化回测，
 * 输出固定口径指标、无泄漏时间切分与双次哈希一致性证据。
 *
 * 用法：pnpm --filter @memelab/worker cross-asset:backtest
 * 可选环境变量：CROSS_ASSET_REPORT_OUT=<path> 写入 JSON 报告。
 * 纯历史模拟：不产生订单、不触碰密钥、无收益承诺。
 */
import { writeFileSync } from "node:fs";
import type {
  AssetClass,
  CrossAssetBacktestConfig,
  CrossAssetSuiteReport,
  OHLCV,
  SourceId,
} from "@memelab/contracts";
import { runCrossAssetSuite } from "../src/backtest/cross-asset";

const TIMEOUT_MS = 20_000;
const LIMIT = 90;
const DAY_MS = 86_400_000;

interface SourceSpec {
  source: SourceId;
  symbol: string;
  url: string;
  parse: (raw: unknown) => OHLCV[];
}
interface SeriesSpec {
  assetClass: AssetClass;
  interval: string;
  sources: readonly SourceSpec[];
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) throw new Error("Non-numeric candle field");
  return n;
};

const sortCandles = (candles: OHLCV[]): OHLCV[] => candles.slice().sort((a, b) => a[0] - b[0]);

const parseOhlcvRows = (rows: unknown[][]): OHLCV[] =>
  sortCandles(
    rows.map((row) => [
      num(row[0]),
      num(row[1]),
      num(row[2]),
      num(row[3]),
      num(row[4]),
      num(row[5]),
    ]),
  );

const SPEC: readonly SeriesSpec[] = [
  {
    assetClass: "crypto_spot",
    interval: "1d",
    sources: [
      {
        source: "gateio",
        symbol: "ETH/USDT",
        url: `https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=ETH_USDT&interval=1d&limit=${LIMIT}`,
        parse: (raw) => {
          if (!Array.isArray(raw)) throw new Error("Invalid Gate.io candlesticks");
          // Gate.io spot 行：[ts(秒), quoteVolume, close, high, low, open, baseVolume, closed]
          return sortCandles(
            raw.map((row: unknown[]) => [
              num(row[0]) * 1000,
              num(row[5]),
              num(row[3]),
              num(row[4]),
              num(row[2]),
              num(row[6]),
            ]),
          );
        },
      },
      {
        source: "binance",
        symbol: "ETH/USDT",
        url: `https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=1d&limit=${LIMIT}`,
        parse: (raw) => {
          if (!Array.isArray(raw)) throw new Error("Invalid Binance klines");
          return parseOhlcvRows(raw as unknown[][]);
        },
      },
    ],
  },
  {
    assetClass: "crypto_perp",
    interval: "1d",
    sources: [
      {
        source: "bitget_futures",
        symbol: "BTC/USDT",
        url: `https://api.bitget.com/api/v2/mix/market/candles?symbol=BTCUSDT&productType=USDT-FUTURES&granularity=1D&limit=${LIMIT}`,
        parse: (raw) => {
          const payload = raw as { code: string; data: unknown[][] };
          if (payload.code !== "00000" || !Array.isArray(payload.data)) {
            throw new Error("Invalid Bitget futures candles");
          }
          return parseOhlcvRows(payload.data);
        },
      },
      {
        source: "okx_swap",
        symbol: "BTC-USDT-SWAP",
        url: `https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=1D&limit=${LIMIT}`,
        parse: (raw) => {
          const payload = raw as { code: string; data: unknown[][] };
          if (payload.code !== "0" || !Array.isArray(payload.data)) {
            throw new Error("Invalid OKX swap candles");
          }
          return parseOhlcvRows(payload.data);
        },
      },
    ],
  },
  {
    assetClass: "equity",
    interval: "1d",
    sources: [
      {
        source: "twelve_data",
        symbol: "AAPL",
        url: `https://api.twelvedata.com/time_series?symbol=AAPL&interval=1day&outputsize=${LIMIT}&apikey=demo`,
        parse: (raw) => {
          const payload = raw as { status: string; values?: Array<Record<string, string>> };
          if (payload.status !== "ok" || !Array.isArray(payload.values)) {
            throw new Error("Invalid Twelve Data time series");
          }
          return sortCandles(
            payload.values.map((v) => [
              Date.parse(`${v.datetime}T00:00:00Z`),
              num(v.open),
              num(v.high),
              num(v.low),
              num(v.close),
              num(v.volume),
            ]),
          );
        },
      },
    ],
  },
  {
    assetClass: "derivative",
    interval: "1d",
    sources: [
      {
        source: "deribit",
        symbol: "BTC-26MAR27-40000-C",
        url: `https://www.deribit.com/api/v2/public/get_tradingview_chart_data?instrument_name=BTC-26MAR27-40000-C&start_timestamp=${Date.now() - (LIMIT + 2) * DAY_MS}&end_timestamp=${Date.now()}&resolution=1D`,
        parse: (raw) => {
          const result = (raw as { result?: Record<string, unknown> }).result;
          if (!result || !Array.isArray(result.ticks) || !Array.isArray(result.close)) {
            throw new Error("Invalid Deribit chart data");
          }
          const ticks = result.ticks as number[];
          const open = result.open as number[];
          const high = result.high as number[];
          const low = result.low as number[];
          const close = result.close as number[];
          const volume = result.volume as number[];
          return sortCandles(
            ticks.map((ts, i) => [
              num(ts),
              num(open[i]),
              num(high[i]),
              num(low[i]),
              num(close[i]),
              num(volume[i]),
            ]),
          );
        },
      },
      {
        source: "okx_options",
        symbol: "BTC-USD-270326-40000-C",
        url: `https://www.okx.com/api/v5/market/candles?instId=BTC-USD-270326-40000-C&bar=1D&limit=${LIMIT}`,
        parse: (raw) => {
          const payload = raw as { code: string; data: unknown[][] };
          if (payload.code !== "0" || !Array.isArray(payload.data)) {
            throw new Error("Invalid OKX option candles");
          }
          return parseOhlcvRows(payload.data);
        },
      },
    ],
  },
];

async function getJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "MemeLab-AlphaEngine-Backtest/1.0", Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const candleMap: Record<string, OHLCV[]> = {};
  const configs: CrossAssetBacktestConfig[] = [];
  const strategies = ["ring_score", "momentum_breakout", "mean_reversion"] as const;
  let windowStart = 0;
  let windowEnd = Number.MAX_SAFE_INTEGER;

  for (const series of SPEC) {
    let loaded: { spec: SourceSpec; candles: OHLCV[] } | null = null;
    const failures: string[] = [];
    for (const spec of series.sources) {
      try {
        const raw = await getJson(spec.url);
        const candles = spec.parse(raw);
        if (candles.length < 40) throw new Error(`only ${candles.length} candles`);
        loaded = { spec, candles };
        break;
      } catch (err) {
        failures.push(`${spec.source}: ${err instanceof Error ? err.message : "error"}`);
      }
    }
    if (!loaded)
      throw new Error(`All sources failed for ${series.assetClass}: ${failures.join("; ")}`);
    const { spec, candles } = loaded;
    windowStart = Math.max(windowStart, candles[0][0]);
    windowEnd = Math.min(windowEnd, candles[candles.length - 1][0]);
    const key = `${series.assetClass}:${spec.source}:${spec.symbol}:${series.interval}`;
    candleMap[key] = candles;
    console.log(
      `loaded ${series.assetClass.padEnd(13)} ${spec.source.padEnd(16)} ${spec.symbol.padEnd(22)} ${candles.length} candles (${new Date(candles[0][0]).toISOString().slice(0, 10)} ~ ${new Date(candles[candles.length - 1][0]).toISOString().slice(0, 10)})${failures.length ? ` fallbackAfter=${failures.join(" | ")}` : ""}`,
    );
    for (const strategyId of strategies) {
      configs.push({
        symbol: spec.symbol,
        assetClass: series.assetClass,
        source: spec.source,
        interval: series.interval,
        startTs: windowStart,
        endTs: windowEnd,
        initialCash: 10_000,
        startupCandleCount: 25,
        strategyId,
        parameters: {},
        validateRolling: true,
      });
    }
  }

  const aligned: Record<string, OHLCV[]> = {};
  for (const [key, candles] of Object.entries(candleMap)) {
    aligned[key] = candles.filter((c) => c[0] >= windowStart && c[0] <= windowEnd);
  }
  const firstKey = Object.keys(aligned)[0];
  console.log(
    `aligned common window: ${new Date(windowStart).toISOString().slice(0, 10)} ~ ${new Date(windowEnd).toISOString().slice(0, 10)} (${aligned[firstKey].length} candles)`,
  );

  const report: CrossAssetSuiteReport = runCrossAssetSuite(configs, aligned, Date.now());
  for (const run of report.runs) {
    const m = run.metrics;
    console.log(
      `${run.config.assetClass.padEnd(13)} ${run.config.strategyId.padEnd(19)} trades=${String(m.tradeCount).padStart(3)} return=${m.totalReturnPct.toFixed(2)}% baseline=${m.baselineReturnPct.toFixed(2)}% maxDD=${m.maxDrawdownPct.toFixed(2)}% win=${(m.winRate * 100).toFixed(1)}% sharpe=${m.sharpe ?? "null"} noLeakage=${run.validation?.noLeakage} hash=${run.reportHash}`,
    );
  }
  console.log(
    `reproducibility allHashesMatch=${report.reproducibility.allHashesMatch} mismatches=${report.reproducibility.mismatchedRunIds.length}`,
  );
  console.log(`CROSS_ASSET_REPORT_JSON=${JSON.stringify(report)}`);

  const out = process.env.CROSS_ASSET_REPORT_OUT;
  if (out) writeFileSync(out, JSON.stringify(report, null, 2), "utf8");
}

main().catch((err) => {
  console.error(`cross-asset backtest fatal: ${err instanceof Error ? err.message : "NonError"}`);
  process.exitCode = 1;
});
