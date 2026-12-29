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

## 4. G1 Gate 当前状态：未通过（待生产 Actions 回推实证）

- 生产 `/health`：`status=degraded`，`safetyPaused=false`、`circuit.openCount=0`、`healthySources=3`、`downSources=2`、`unconfiguredSources=8`、`totalSources=13`；新增 8 源处于 `not_configured`（未伪造 healthy）。
- Actions `workflow_dispatch` run `52482051732`（`task=market`，涵盖 20 目标出口采集 + HMAC 回推）提交后处于 `queued`，GitHub runner 尚未分配；当前无 `in_progress` 或并发组占用，属平台排队延迟。
- 待该运行完成后核验：`source_status` 四类资产出现 `healthy`、D1 `market_ticker` 含 `crypto_perp`/`equity`/`derivative` 且四对虚拟币中真实挂牌对有行、`provider_call_log` 对未挂牌对记录 `SYMBOL_NOT_FOUND`；全部满足且无未闭环 P1 后，方可勾选 G1 Gate 并进入 #81。
