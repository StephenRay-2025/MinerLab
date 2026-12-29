# G1 多资产数据层执行计划（#79 / #80 展开）

- 依据：`AlphaEngine/CHARTER.md` §3、`docs/decisions/ADR-0011-multi-asset-contracts.md`
- 日期：2026-12-29
- 门禁：G0 已通过（v0.9.0 基座 + #84 P1 闭环）；G1 未通过前不进入 #81 策略注册表

## 1. 任务展开

| 编号 | 任务                       | 交付物                                                     | 验收判据                                                                             |
| ---- | -------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 79-1 | ADR-0011 与 G1 执行计划    | `ADR-0011`、`G1_MULTI_ASSET_PLAN.md`                       | 资产类别、合规边界、回滚路径明确，SIM_ONLY 不变                                      |
| 79-2 | 多资产统一契约与迁移 0009  | `market.ts`、`0009_multi_asset.sql`                        | 13 源 Zod 校验通过；`asset_class` 列与 `instrument_spec` 表在真实 D1 生效            |
| 79-3 | Provider 注册表与仓储适配  | `providers/index.ts`、`repositories/market-data.ts`        | 按类查询返回正确源；`insertTicker`/`getLatestTicker` 保留 `asset_class`              |
| 80-1 | 8 个只读多资产 Provider    | `providers/*.ts`                                           | 每类 ≥2 个真实源；纯解析函数单测 + 脱敏 + 错误分类 + 注入式 fetch                    |
| 80-2 | 四对虚拟币与多资产采集目标 | `providers/availability.ts`、`scripts/egress-collector.ts` | `PRL/USDT`、`PRL/BTC`、`ETH/USDT`、`QUANTUS/USDT` 均在出口目标；未挂牌如实报失败     |
| 80-3 | 测试、生产冒烟与台账回填   | 单测/集成测试、`METRICS_LEDGER.md`、Excel 进度表           | format/typecheck/schema/build/test/dry-run 全绿；生产 D1 迁移 + Actions 签名回推实证 |

## 2. 资产类别与数据源矩阵（2026-12-29 本地出口实测）

| 资产类别      | 数据源                                                                               | 目标标的                                                      | 出口实测                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `crypto_spot` | `binance`、`bitget`、`gateio`、`mexc`、`dex_screener`、`geckoterminal`、`solana_rpc` | 旧 5 目标 + `PRL/USDT`、`PRL/BTC`、`ETH/USDT`、`QUANTUS/USDT` | Bitget/Gate.io/MEXC `PRLUSDT`、`ETHUSDT` 200；Binance 仅 `ETHUSDT`；`PRLBTC`、`QUANTUSUSDT` 四家均无挂牌 |
| `crypto_perp` | `binance_futures`、`bitget_futures`                                                  | `BTC/USDT`                                                    | 均 200，含 `markPrice`、`fundingRate`、`openInterest`                                                    |
| `equity`      | `yahoo_finance`、`cnbc_quote`                                                        | `AAPL`                                                        | Yahoo query2 + UA 200；CNBC quote 200                                                                    |
| `derivative`  | `deribit`、`okx_options`                                                             | `BTC-30DEC26-48000-C`、`BTC-USD-261230-48000-C`               | Deribit `public/ticker` 200（last=0.018，vol=50.1）；OKX `market/ticker` 200（last=0.0155，vol=2528）    |

> 说明：以上为本地出口实测；生产以 Actions 出口 + `/api/internal/ingest` 回推结果为准，`source_status` 如实记录 `healthy`/`down`，不伪造健康。

## 3. 质量与红线

1. 所有新增 Provider 只读、无密钥、无下单能力；`SIM_ONLY` 守卫不变。
2. 原始响应经 `sanitizeRaw` 脱敏后写入 `market_ticker.raw`；不含堆栈与请求头。
3. 上游无 `last` 成交价（如部分冷门期权 `last=""`）抛 `EXCHANGE_NOT_AVAILABLE`，不改用中间价或 mark 价冒充成交价。
4. 行情时间戳经 `assessQuality` 判定 `fresh/stale/invalid`；`invalid` 不落库。
5. 对四对虚拟币中不存在的交易对返回稳定错误码 `SYMBOL_NOT_FOUND`（由 `EXCHANGE_NOT_AVAILABLE` 映射并在出口脚本按交易所错误体识别），不臆造替代标的。

## 4. 阶段检查（G1 Gate）

- 四类资产各 ≥2 个只读源接入且通过单测与真实 D1 集成测试。
- `pnpm format:check`、前后端 typecheck、`pnpm schema`、`pnpm run build:dashboard`、`pnpm test`、`wrangler deploy --dry-run --env production` 全绿，用例数只增不减。
- 生产 D1 执行 `0009` 远程迁移；触发 Actions `market` 验证签名回推落库与 `/health` 状态。
- 全绿且无未闭环 P1 后，方进入 #81 策略注册表。
