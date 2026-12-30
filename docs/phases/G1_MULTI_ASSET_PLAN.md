# G1 多资产数据层执行计划（#79 / #80 展开）

- 依据：`AlphaEngine/CHARTER.md` §3、`docs/decisions/ADR-0011-multi-asset-contracts.md`
- 日期：2026-12-29
- 门禁：G0 已通过（v0.9.0 基座 + #84 P1 闭环）；**G1 已于 2026-12-29 17:05 通过**（四类资产各 ≥2 healthy 源、10 个 healthy 源、178 用例全绿、无未闭环 P1）

## 1. 任务展开

| 编号 | 任务                           | 交付物                                                     | 验收判据                                                                             | 状态 |
| ---- | ------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---- |
| 79-1 | ADR-0011 与 G1 执行计划        | `ADR-0011`、`G1_MULTI_ASSET_PLAN.md`                       | 资产类别、合规边界、回滚路径明确，SIM_ONLY 不变                                      | ✅   |
| 79-2 | 多资产统一契约与迁移 0009–0011 | `market.ts`、`0009`–`0011` SQL                             | 15 源 Zod 校验通过；`asset_class` 列与 `instrument_spec` 表在真实 D1 生效            | ✅   |
| 79-3 | Provider 注册表与仓储适配      | `providers/index.ts`、`repositories/market-data.ts`        | 按类查询返回正确源；`insertTicker`/`getLatestTicker` 保留 `asset_class`              | ✅   |
| 80-1 | 10 个只读多资产 Provider       | `providers/*.ts`                                           | 每类 ≥2 个真实源；纯解析函数单测 + 脱敏 + 错误分类 + 注入式 fetch                    | ✅   |
| 80-2 | 四对虚拟币与多资产采集目标     | `providers/availability.ts`、`scripts/egress-collector.ts` | `PRL/USDT`、`PRL/BTC`、`ETH/USDT`、`QUANTUS/USDT` 均在出口目标；未挂牌如实报失败     | ✅   |
| 80-3 | 测试、生产冒烟与台账回填       | 单测/集成测试、`METRICS_LEDGER.md`、Excel 进度表           | format/typecheck/schema/build/test/dry-run 全绿；生产 D1 迁移 + Actions 签名回推实证 | ✅   |

## 2. 资产类别与数据源矩阵（Actions 出口实测，run `52487423310`）

| 资产类别      | 数据源                                                                               | 目标标的                                                      | 生产实测                                                                                                       |
| ------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `crypto_spot` | `binance`、`bitget`、`gateio`、`mexc`、`dex_screener`、`geckoterminal`、`solana_rpc` | 旧 5 目标 + `PRL/USDT`、`PRL/BTC`、`ETH/USDT`、`QUANTUS/USDT` | 4 healthy（`dex_screener`、`solana_rpc`、`gateio`、`mexc`）；`PRL/BTC`、`QUANTUS/USDT` 如实 `SYMBOL_NOT_FOUND` |
| `crypto_perp` | `binance_futures`、`bitget_futures`、`okx_swap`                                      | `BTC/USDT`、`BTC-USDT-SWAP`                                   | 2 healthy（`bitget_futures`、`okx_swap`）；`binance_futures` 451 如实 `down`                                   |
| `equity`      | `yahoo_finance`、`cnbc_quote`、`twelve_data`                                         | `AAPL`                                                        | 2 healthy（`cnbc_quote`、`twelve_data`）；Yahoo 429 如实 `down`；收盘价按 7 天 stale 窗口判有效                |
| `derivative`  | `deribit`、`okx_options`                                                             | `BTC-30DEC26-48000-C`、`BTC-USD-261230-48000-C`               | 2 healthy，含真实成交价与成交量                                                                                |

## 3. 质量与红线

1. 所有新增 Provider 只读、无密钥、无下单能力；`SIM_ONLY` 守卫不变。
2. 原始响应经 `sanitizeRaw` 脱敏后写入 `market_ticker.raw`；不含堆栈与请求头。
3. 上游无 `last` 成交价（如部分冷门期权 `last=""`）抛 `NO_LAST_TRADE`，不改用中间价或 mark 价冒充成交价。
4. 行情时间戳按资产类别经 `assessQuality` 判定 `fresh/stale/invalid`：虚拟币/合约/加密期权 60s/300s；股票 15min/7 天；`invalid` 不落库。
5. 对四对虚拟币中不存在的交易对返回稳定错误码 `SYMBOL_NOT_FOUND`，不臆造替代标的。

## 4. G1 Gate 判定（2026-12-29 17:05）

- 四类资产各 ≥2 healthy 源：✅（`crypto_spot` 4、`crypto_perp` 2、`equity` 2、`derivative` 2）
- 统一契约、质量状态、脱敏、限流与稳定错误码：✅
- 单测 + 真实 D1 集成测试：✅（全仓 178 用例全绿，0 跳过）
- 生产 D1 迁移 0009–0011 与 Actions 签名回推：✅（run `52487423310`，`ok=14 failed=8`，22 次 ingest 全部 200，`trigger status=202`）
- `/health`：`healthySources=10`、`downSources=5`、`unconfiguredSources=0`、`safetyPaused=false`、`circuit.openCount=0`：✅ 无未闭环 P1
- `SIM_ONLY` 代码级守卫未改动：✅

**结论：G1 Gate 通过，允许进入 #81 策略注册表与 #82 跨资产回测。**

## 5. 补充：SafeTrade 接入 PRL/PEARL 与 QUANTUS（2026-12-29 23:17）

- **发现**：`safetrade.com` 在线，官方公开 REST API 为 `https://safe.trade/api/v2/trade/public/tickers/{market}`（`https://safetrade.com/api/v2/...` 同源），Swagger 见 `https://safe.trade/api/v2/trade/public/swagger.json`。SafeTrade 于 2026-10-18 将 `PRL` 代码改为 `PEARL`，并挂牌 `PEARL/USDT`、`PEARL/BTC`、`QUANTUS/USDT`、`QTC/USDT`——解释此前 `PRL/BTC` 与 `QUANTUS/USDT` 在四家 CEX 均无挂牌。
- **实现**：迁移 `0012_safetrade_source.sql` 登记第 16 个只读源；`providers/safetrade.ts` 提供 `PRL/* → pearl*` 与 `QTC/USDT → qtcusdt` 别名映射、官方 `ticker.Ticker` 解析（`volume`/`amount` 分别为计价/基础成交额）、404→`SYMBOL_NOT_FOUND`、双主机回退与脱敏；`availability.ts` 新增 4 个 Actions 采集目标（`PRL/USDT`、`PRL/BTC`、`QUANTUS/USDT`、`QTC/USDT`），`allEgressCollectionTargets()` 由 22 增至 26。
- **TLS 指纹适配**：SafeTrade 的 Cloudflare 按 TLS/JA3 指纹拦截 Node/undici fetch（同 IP 下 curl 200、Node fetch 403），且对浏览器 UA 有要求。新增 `scripts/curl-fetch.ts`（`FetchLike` 的 curl 传输实现，支持代理多响应头块），仅对 `safetrade` 目标在 Actions 采集器启用；Provider 解析与注入式契约不变，无第三方代理或凭据。
- **生产实证**：Actions run `52550280027`（success）首轮三个目标全 200；2026-12-30 补入 `QTC/USDT` 后 Actions run `52660084661`（success）SafeTrade 四目标全 200（最后一项 560ms），4 次 HMAC 回推均 200，`trigger status=202`，`egress collector done: ok=18 failed=8`。生产 D1 `source_status.safetrade=healthy`，`market_ticker` 落库 `PEARL/USDT`、`PEARL/BTC`、`QUANTUS/USDT`、`QTC/USDT=0.3167`（`volume=21067.4099`、`quote_volume=6820.04288612`），均 `quality=fresh`、`asset_class=crypto_spot`。
- **状态**：12 段迁移、16 源、26 个 Actions 出口目标、188 用例全绿（worker 183 + dashboard 5）；`SIM_ONLY` 未改动。
