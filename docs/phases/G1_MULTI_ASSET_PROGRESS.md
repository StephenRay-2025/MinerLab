# G1 多资产扩展进度记录（2026-12-29）

- 依据：`docs/decisions/ADR-0011-multi-asset-contracts.md`、`docs/phases/G1_MULTI_ASSET_PLAN.md`
- 提交：`a25349d`（#79/#80 主体）、`5c436dd`（Bitget 未挂牌交易对错误码归一）
- 生产构建：`6257f493-8d6c-477e-8a31-147e47ab479c`、`75c36ece-8d26-4687-8277-1b870c940001` 均 success

## 1. 已落地

| 项目             | 结果                                                                                                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 契约扩展         | `assetClassSchema`（4 类）、`instrumentSpecSchema`、13 个 `SourceId`、`SOURCE_ASSET_CLASS`、`normalizeInstrumentSymbol`、`providerDescribe.assetClass` |
| D1 迁移 0009     | 生产已应用（第 9 条迁移）；`market_ticker` 等 5 表新增 `asset_class`，`source_status` 13 源 / 4 类，`instrument_spec` 表已建                           |
| Provider 注册表  | 13 个只读 Provider；`providersByAssetClass()` 每类 ≥2 源                                                                                               |
| Actions 出口目标 | 旧 5 目标函数语义不变；新增 `allEgressCollectionTargets()` 共 20 目标供 `egress-collector.ts` 串行采集                                                 |
| 测试             | 新增 3 个测试文件 13 用例；全仓 **177 用例全绿**（worker 172 + dashboard 5），format / typecheck / schema / dashboard build / 生产 dry-run 全通过      |

## 2. 四对虚拟币真实挂牌核对（本地出口实测）

| 交易对         | 实测结果（2026-12-29）                                                                     | 采集目标                  |
| -------------- | ------------------------------------------------------------------------------------------ | ------------------------- |
| `PRL/USDT`     | Bitget 200（last 0.05371）、Gate.io 200（0.05343）、MEXC 200（0.05369）                    | 3 源                      |
| `PRL/BTC`      | Bitget HTTP 400 `code 40034`（未挂牌）；Binance/Gate.io/MEXC 亦无此对                      | 如实标 `SYMBOL_NOT_FOUND` |
| `ETH/USDT`     | Binance 200（1554.44）、Bitget 200（1554.98）、Gate.io 200（1562.96）、MEXC 200（1555.39） | 4 源                      |
| `QUANTUS/USDT` | Bitget HTTP 400 `code 40034`（未挂牌）；Binance/Gate.io/MEXC 亦无此对                      | 如实标 `SYMBOL_NOT_FOUND` |

> 未挂牌交易对不采用替代交易对或合成价格；后续若需覆盖 QUANTUS，需所有者确认是否改用 DEX 上的 `QTC` 地址并另开 ADR（ADR-0011 §4）。

## 3. 四类资产其余目标本地出口实测（16/16 有真实响应）

| 资产类别      | 源 / 目标                                                           | 实测                                                                |
| ------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `crypto_perp` | `binance_futures` BTC/USDT、`bitget_futures` BTC/USDT               | 均 HTTP 200，含真实 `last`/`markPrice`/`fundingRate`/`openInterest` |
| `equity`      | `yahoo_finance` AAPL、`cnbc_quote` AAPL                             | 均 HTTP 200（需浏览器 User-Agent）                                  |
| `derivative`  | `deribit` BTC-30DEC26-48000-C、`okx_options` BTC-USD-261230-48000-C | 均 HTTP 200，含真实 `last_price`/`last` 与成交量                    |

## 4. G1 Gate 最终状态：已通过（2026-12-29 17:05）

生产 Actions run `52487423310`（`task=market`，22 目标出口采集 + HMAC 回推）`success`，`ok=14 failed=8`、22 次 ingest 全部 200、`trigger status=202`。

| 资产类别      | healthy 源数 | 源清单                                         |
| ------------- | ------------ | ---------------------------------------------- |
| `crypto_spot` | 4            | `dex_screener`、`solana_rpc`、`gateio`、`mexc` |
| `crypto_perp` | 2            | `bitget_futures`、`okx_swap`                   |
| `equity`      | 2            | `cnbc_quote`、`twelve_data`                    |
| `derivative`  | 2            | `deribit`、`okx_options`                       |

- 生产 `/health`：`healthySources=10`、`downSources=5`、`unconfiguredSources=0`、`totalSources=15`、`safetyPaused=false`、`circuit.openCount=0`；5 个 down 源如实保留稳定错误码（`EXCHANGE_NOT_AVAILABLE` / `RATE_LIMIT_EXCEEDED` / `SYMBOL_NOT_FOUND`），未伪造健康。
- `market_ticker` 四类均有真实行：`crypto_spot` 57、`crypto_perp` 6、`equity` 4、`derivative` 10；`PRL/USDT` 3 源、`ETH/USDT` 3 源真实落库，`PRL/BTC` 与 `QUANTUS/USDT` 如实 `SYMBOL_NOT_FOUND`。
- 过程中修复的三个真实缺陷：Bitget 未挂牌 400 → `SYMBOL_NOT_FOUND`；股票收盘时间戳被 5 分钟加密窗口误判 `invalid` → 资产类别感知新鲜度；Binance Futures 451 导致合约类仅 1 healthy → 补 `okx_swap`。
- 全仓 **178 用例全绿**（worker 173 + dashboard 5），`SIM_ONLY` 守卫未改动，无未闭环 P1。
