# v0.2.0 变更记录

## 2026-12-22 — Market Data 实施完成

- `packages/contracts`：新增统一行情模型（Ticker/OHLCV/OrderBook/Trade）、`sourceId`、`DataQuality`、Provider Describe schema、`normalizeSymbol`、`assessQuality`；以 workspace 包接入 worker。
- `apps/worker/src/providers/`：新增 Provider 抽象与注册表；实现 5 个只读 Provider（Binance、Bitget、DEX Screener、GeckoTerminal、Solana RPC）。
- typed error 体系（NetworkError/RateLimitExceeded/RequestTimeout/ExchangeNotAvailable/InvalidResponse/NotSupported）与 `toProviderError` 归一化。
- `fetchJson`：超时（AbortController）、5xx/网络错误退避重试（最多 3 次）、429 快速失败、4xx 受控映射。
- `RateLimiter`：时间戳窗口 + cost 权重，超限 fail-fast，状态可外部注入。
- `sanitizeRaw`：原始响应脱敏留存（敏感键 REDACTED、超长截断、循环引用返回 null）。
- `services/market-collector.ts`：采集编排，逐源限流/落库/调用日志/source_status 健康升级，单源失败隔离。
- `repositories/market-data.ts`：Ticker/调用日志写入、source_status 升级、最新 Ticker 查询。
- `migrations/0002_market_data.sql`：market_ticker、ohlcv_candle、orderbook_snapshot、trade_sample、provider_call_log 及索引。
- `scheduler/market-cron.ts` + `index.ts`：新增 `*/2 * * * *` 市场采集 Cron，与 15 分钟健康巡检并行，按 cron 表达式分发。
- `wrangler.jsonc`：顶层与 production 环境均注册两条 cron。
- 测试：新增 market-contracts、providers（解析/限流/重试/脱敏）、market-collector（真实 D1）测试；合计 33 项通过。

决策依据：`ADR-0001`（已接受）。本阶段未改变冻结路线图范围。
