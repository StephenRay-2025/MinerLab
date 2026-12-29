# ADR-0011: G1 多资产统一契约与只读 Provider 抽象扩展

- **状态**：已接受（Accepted）
- **日期**：2026-12-29
- **影响阶段**：AlphaEngine G1（对应 #79 / #80），基座 MemeLab v0.9.0
- **决策者**：项目所有者（2026-12-29 要求先展开 #79/#80 并优先做多资产扩展）
- **相关 ADR**：ADR-0001（统一行情模型）、ADR-0009（外部调度器与 HMAC）、ADR-0010（Actions 出口采集回推）、`AlphaEngine/CHARTER.md`

## 1. 上下文（Context）

AlphaEngine 目标要求 AI 依据虚拟币、合约、股票及二级衍生品行情运行多策略 24 小时交易。MemeLab 已交付统一 `Ticker`/`OHLCV`/`OrderBook`/`Trade` 契约与 5 个只读虚拟币 Provider，但 `sourceIdSchema` 硬编码 5 个虚拟币源，D1 行情表无资产类别维度，无法承载合约、股票与期权数据。

Cloudflare 边缘出口对部分 CEX 封锁，实测 GitHub Actions 出口可访问 Binance/Bitget/Gate.io/MEXC/Yahoo/CNBC/Deribit/OKX 公共只读接口；因此新增源统一走 ADR-0010 的 Actions 出口 + HMAC 回推链路，Worker 侧策略 A/C 语义保持不变。

## 2. 决策（Decision）

1. **四类资产枚举**：`crypto_spot`、`crypto_perp`、`equity`、`derivative`。在 `packages/contracts/src/market.ts` 增加 `assetClassSchema`、`instrumentSpecSchema`、扩展 `sourceIdSchema` 至 15 个源，并为 `tickerSchema` 增可选 `assetClass` 与衍生品字段（`markPrice`、`openInterest`、`fundingRate`、`impliedVolatility`）；旧字段与默认语义不变，保持向后兼容。
2. **Provider 抽象不重写**：复用现有 `Provider` 接口（注入式 `fetch`、能力声明、限流、脱敏、错误分类），在 `providerDescribeSchema` 增加 `assetClass`；注册表扩展为 15 源并提供按资产类别筛选。新增 10 个只读 Provider：
   - 合约：`binance_futures`、`bitget_futures`、`okx_swap`
   - 股票：`yahoo_finance`、`cnbc_quote`、`twelve_data`（公开 demo 额度，无密钥无付费）
   - 二级衍生品（期权）：`deribit`、`okx_options`
   - 虚拟币现货补充：`gateio`、`mexc`
   - 质量口径按资产类别区分：虚拟币/合约/加密期权沿用 60s fresh / 300s stale；股票收盘与周末报价采用 15min fresh / 7 天 stale，超 7 天判 invalid，避免把真实收盘价误判为无效。
3. **D1 迁移 0009–0011**：0009 为 `market_ticker` / `ohlcv_candle` / `orderbook_snapshot` / `trade_sample` / `provider_call_log` 增加 `asset_class TEXT NOT NULL DEFAULT 'crypto_spot'`，为 `source_status` 增加 `asset_class` 列并登记新源为 `not_configured`，新增 `instrument_spec` 合约规格表；0010 与 0011 分别补登 `twelve_data` 与 `okx_swap`。
4. **虚拟币四对目标**：在 Actions 出口目标中加入 `PRL/USDT`、`PRL/BTC`、`ETH/USDT`、`QUANTUS/USDT`。仅采集上游真实挂牌交易对；未挂牌（如当前 Binance/Bitget/Gate.io/MEXC 均无 `PRL/BTC` 与 `QUANTUS/USDT`）一律以 `kind="failure"` 如实标 `down` + 稳定错误码 `SYMBOL_NOT_FOUND`，**禁止用替代交易对或合成价格冒充**。
5. **安全与合规边界**：G0–G4 生产代码维持 `SIM_ONLY` 代码级守卫，新 Provider 全部只读、无账户/下单/划转能力；股票、合约与期权的真实交易接入须在 G5 前完成辖区合规审查与数据源服务条款核对并另开 ADR（执行 `AlphaEngine/CHARTER.md` §2 第 4 条）。

## 3. 变更原因（Rationale）

- 复用已验证的契约驱动分层与 HMAC 回推链路，避免为四类资产另起一套采集与鉴权体系。
- `asset_class` 采用 `NOT NULL DEFAULT 'crypto_spot'` 增量列，历史迁移与已有测试零破坏。
- 所有新源先以只读公共接口接入，可在不触碰实盘红线的前提下验证数据质量、成本与稳定性，为 #81 多策略与 #82 跨资产回测提供真实数据。

## 4. 后果（Consequences）

### 正面

- 四类资产各有 ≥2 个真实只读源，统一 Ticker 模型与质量/限流/脱敏口径，可直接进入 G1-b 质量验证与 G2 策略回测。
- Actions 出口目标扩展不改变 Worker 侧策略 A/C 语义，旧测试与生产 `/health` 口径保持兼容。

### 负面 / 代价

- Actions 出口串行采集目标由 5 个增至多资产全量，单轮耗时与 D1 写入增加仍在免费额度内；若某源被上游封禁则如实 `down`，不承诺全源 healthy。
- `PRL/BTC`、`QUANTUS/USDT` 在已探测交易所暂无挂牌，烟测中预期为失败项；后续需由所有者确认是否改用 DEX 地址或替换标的，任何替换写 ADR 记录。

## 5. 回滚方案

将 `availability.ts` 的 `allEgressCollectionTargets()` 回落为 `egressCollectionTargets()`（仅旧 5 目标）、`egress-collector.ts` 改回调用旧函数；`0009` 迁移只增列增表，不删除或改写历史数据，无需回滚表结构。
