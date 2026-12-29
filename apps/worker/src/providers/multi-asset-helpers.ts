import {
  assessQuality,
  tickerSchema,
  type AssetClass,
  type SourceId,
  type Ticker,
} from "@memelab/contracts";
import { NoLastTrade } from "./errors";
import type { HttpOptions } from "./http";
import type { ProviderRequest } from "./types";

/** 上游字符串数值统一转 number；非法或缺失返回 null，绝不填 0 冒充。 */
export function decimal(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 0 在股票开盘价/最高价/最低价场景中代表「无数据」，统一归一为 null。 */
export function positiveDecimal(value: unknown): number | null {
  const n = decimal(value);
  return n != null && n > 0 ? n : null;
}

export function multiAssetHttpOptions(
  req: ProviderRequest,
  source: SourceId,
  maxAttempts = 2,
): HttpOptions {
  return {
    source,
    timeoutMs: req.timeoutMs,
    maxAttempts,
    backoffBaseMs: 200,
    now: req.now,
  };
}

export interface TickerFields {
  symbol: string;
  source: SourceId;
  assetClass: AssetClass;
  timestamp: number;
  now: number;
  last: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close?: number | null;
  volume?: number | null;
  quoteVolume?: number | null;
  bid?: number | null;
  ask?: number | null;
  markPrice?: number | null;
  fundingRate?: number | null;
  openInterest?: number | null;
  impliedVolatility?: number | null;
}

/**
 * 股票非 24/7 交易：收盘后与周末最后交易日报价可达数日，应标 stale 而非 invalid；
 * 超过 7 天（含长假与周末）才视为无效。虚拟币/永续/加密期权仍沿用 60s/300s。
 */
export const EQUITY_FRESH_MS = 15 * 60_000;
export const EQUITY_STALE_MS = 7 * 24 * 60 * 60_000;

/** 统一 Ticker 构造：校验 last 有效性并按资产类别时间戳评估质量。 */
export function buildTicker(fields: TickerFields): Ticker {
  const last = decimal(fields.last);
  if (last == null || last <= 0) {
    throw new NoLastTrade(fields.source);
  }
  const isEquity = fields.assetClass === "equity";
  return tickerSchema.parse({
    symbol: fields.symbol,
    source: fields.source,
    assetClass: fields.assetClass,
    timestamp: fields.timestamp,
    open: fields.open ?? null,
    high: fields.high ?? null,
    low: fields.low ?? null,
    close: fields.close ?? null,
    last,
    volume: fields.volume ?? null,
    quoteVolume: fields.quoteVolume ?? null,
    bid: fields.bid ?? null,
    ask: fields.ask ?? null,
    quality: isEquity
      ? assessQuality(fields.timestamp, fields.now, EQUITY_FRESH_MS, EQUITY_STALE_MS)
      : assessQuality(fields.timestamp, fields.now),
    raw: null,
    markPrice: fields.markPrice ?? null,
    fundingRate: fields.fundingRate ?? null,
    openInterest: fields.openInterest ?? null,
    impliedVolatility: fields.impliedVolatility ?? null,
  });
}
