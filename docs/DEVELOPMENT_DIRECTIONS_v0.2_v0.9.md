# MemeLab 后续版本开发方向细化（v0.2.0 – v0.9.0）

- 文档类型：开发方向细化报告（实现层建议）
- 基线：`ROADMAP.md`（冻结版 1.0）+ `MemeLab_v0.1.0_Development_Plan.md`
- 调研方法：2026-12-21 用 7 个并行 Agent 在 GitHub 检索下表参考项目的 README、目录结构与关键源码
- 状态：建议稿。**本文不修改冻结路线图**；凡涉及范围、阶段顺序、关键技术选型或发布门槛的实质变更，须先按 `ROADMAP.md` 第 8 节创建 ADR 并经项目所有者确认。
- 不可突破的红线（沿用冻结基线）：v1.0.0 前零真实下单、不存私钥/API Secret、零新增付费成本、数据缺失不得推断为安全、空状态不得伪造。

## 0. 调研来源与可信度

下表列明实际检索到的仓库与用途；标注"最接近"的表示未找到用户所列的确切原名，采用功能等价的活跃项目。

---

版本 用户所列参考项目 实际检索到的仓库（GitHub） 可信度

---

v0.2.0 CCXT `ccxt/ccxt`（MIT，100+ 交易所） 高
v0.3.0 Solana Token Scanner `daniel-czar/helios-oss`、`mishafyi/megagecko-pool-fetcher` 等 中（最接近）
v0.4.0 RugCheck / Scout `klausschwablovesyou/rugcheck`(Rust)、`Aleshaolshop29/rugguard-scout`(Python) 中（官方 rugcheck.xyz 仓库未公开）
v0.5.0 Freqtrade `freqtrade/freqtrade`（develop 分支） 高
v0.6.0 Hummingbot / Freqtrade `hummingbot/hummingbot` + `freqtrade/freqtrade` 高
v0.7.0 Cloudflare Templates `cloudflare/templates`（react-router-hono-fullstack、saas-admin、openauth、chanfana-openapi） 高
v0.8.0 Freqtrade / PortfolioBench `freqtrade/freqtrade` + `mlsys-io/PortfolioBench` 高（PortfolioBench 为 freqtrade fork 封装）
v0.9.0 Cloudflare 官方模板及测试示例 `cloudflare/templates` + `cloudflare/workers-sdk` 测试示例 高

---

已排除的可疑来源：`MoonSwimmerArouse/rugcheck-scout`（README 为诱导性下载器，疑似恶意/dummy，不采用）。已停维/归档模板：`vite-react`（转 `react-starter`）、`next-on-pages`（转 `next-starter`/OpenNext），新项目不基于二者起步。

关键调研结论（供各版本复用）：

- CCXT 的统一接口与错误分类成熟，但其常驻 Throttler（依赖 sleep/后台 loop）与 ws 重依赖不适合 Workers，只取接口契约与模型定义。
- Solana 发现的主流路径是「链上 program account 订阅 + 第三方 API 双通道」；Workers 无长连接，必须以 Cron 轮询 + 游标替代流式监听。
- RugCheck 只检测 authority/supply/持仓集中度，**不检测 LP 锁**，明确记 `not_checked`；官方无数值评分。缺失数据一律升级为 WARNING，绝不当作安全。
- Freqtrade 的评分实为 hyperopt 参数而非信号打分；其最有价值的部分是三阶段策略接口、信号列契约与 `shift(1)` 防泄漏。
- Hummingbot 的订单状态机与幂等设计可直接映射到 D1 事务；必须纯模拟落地（PaperTrade + SIM_ONLY 守卫）。
- PortfolioBench 以「策略×资产×周期」矩阵评测，含 1/N 等权基线；Alpha/Beta 未实现，不去杜撰。
- Cloudflare 官方模板的测试范式（`cloudflareTest`/`readD1Migrations`/`SELF.fetch`）与 v0.1.0 已建骨架完全一致，可平滑衔接。

## 1. 跨版本统一约定

在展开各版本前，先固化贯穿 v0.2.0–v0.9.0 的工程约定，避免逐版本重复决策。

### 1.1 分层与依赖方向

沿用 v0.1.0 已建结构：`endpoints`（控制器，只解析/调用/格式化）→ `services`（业务规则，不依赖 Hono Context）→ `repositories`（D1 与外部调用集中层）。新增 Provider、风险规则、策略、撮合、回测模块分别归入 `services/` 或独立的 `packages/`，不得在端点内写业务规则或散落 SQL。

### 1.2 统一行情模型（v0.2.0 建立，后续所有版本复用）

参考 CCXT `ts/src/base/types.ts`，用 Zod 定义并落在 `packages/contracts`：

- `Ticker`：symbol、timestamp、open/high/low/close/last、bid/ask(+Volume)、vwap、quoteVolume/baseVolume、change/percentage、source、quality。
- `OHLCV`：`[timestamp, open, high, low, close, volume]`，附 timeframe 与 source。
- `OrderBook`：bids/asks `[price, amount][]`，timestamp、nonce。
- `Trade`：id、price、amount、side、timestamp、fee。

symbol 归一化：统一 `BASE/QUOTE` 大写格式；内置交易所别名映射（binance/bitget），不引入全量 CCXT 交易所表。

### 1.3 错误分类与限流（参考 CCXT errors.ts + throttle.ts）

- 错误类型化：`ProviderError` → `NetworkError` / `RateLimitExceeded` / `RequestTimeout` / `ExchangeNotAvailable` / `InvalidResponse`，经统一 `onError` 映射为 MemeLab 错误信封。
- 限流在 Workers 用「时间戳判断 + 指数退避 + 单次请求 cost 权重」实现，**不做常驻排队队列**；高频/强顺序场景留待 v0.9.0 评估 Durable Object。
- 遇 `RateLimitExceeded` 快速失败并记录，不无限重试；5xx 最多 3 次退避重试。

### 1.4 数据质量与缺失语义（贯穿 v0.3.0–v0.8.0）

- 每条外部数据带 `quality`（fresh/stale/invalid）与 `source`、`observedAt`；原始响应留存（脱敏后）以便审计。
- **缺失数据统一记为 UNKNOWN 或 not_configured，不得推断为安全/健康/已连接**。硬性拒绝（如 Mint/Freeze 活跃）优先于任何综合评分。
- 所有派生结果（风险、评分、信号、回测）必须可追溯到输入快照与规则/策略版本。

### 1.5 每版本必备交付（沿用 ROADMAP 第 6 节）

每版独立维护 `PLAN.md`、`CHANGELOG.md`、`TEST_REPORT.md`、`ACCEPTANCE.md`、`KNOWN_ISSUES.md`；完成 typecheck + 单测 + 集成测试；涉及 Cloudflare 的阶段完成部署验证；项目所有者验收后创建独立 Git Tag。不得仅凭代码生成或页面可打开就认定完成。

## 2. v0.2.0 — Market Data（CEX 与 Solana 数据接入）

参考项目：CCXT（+ Solana RPC / DEX Screener / GeckoTerminal）

### 借鉴要点（来自调研）

- `Exchange` 基类统一 `fetchTicker` / `fetchOHLCV` / `fetchOrderBook` / `fetchTrades` 签名，各交易所 override；`describe()` 声明 API 树与请求 cost。
- 错误继承树与 429/5xx 映射；限流用 cost 权重。
- 端点：Binance `ticker/24hr`、`klines`、`depth`、`trades`；Bitget `spot/v1/market/ticker(s)/candles/depth` 与 `mix/v1` 合约版。

### 细化方向

- 建立 `Provider` 抽象：每个数据源实现统一接口，`describe()` 声明能力（支持哪些方法、cost、限流阈值）；只实现公共只读行情，不碰账户/下单端点。
- 实现 5 个 Provider：Binance、Bitget（CEX）；DEX Screener、GeckoTerminal（聚合）；Solana RPC（链上基础，仅连接与基础查询）。
- 统一行情模型与 symbol 归一化（见 1.2）；原始响应脱敏留存 + `quality` 状态。
- 超时、限流、退避重试、错误分类（见 1.3）；数据源健康状态写入 v0.1.0 已有的 `source_status` 表，从 `not_configured` 升级为真实状态。

### 数据模型增量

`market_ticker`、`ohlcv_candle`、`orderbook_snapshot`、`trade_sample`、`provider_call_log`（记录 source/端点/cost/耗时/错误码，限流与成本追踪）。

### 任务与验收要点

F：Provider 抽象 → CEX 两源 → 聚合两源 → Solana RPC → 统一模型与归一化 → 限流/退避/错误 → 健康检查集成。
验收：各源可独立测试；解析有单测；无效数据不进入有效行情；上游故障不致整任务崩溃；无付费 API 依赖；`source_status` 反映真实健康度。

### Workers 适配约束

只读子集、按需 tree-shake；抓取放 Cron + `waitUntil`，无常驻 loop；限流用时间戳判断，不照搬 CCXT Throttler；避免 ws 与大依赖。

## 3. v0.3.0 — Discovery（代币与交易池发现）

参考项目：Solana Token Scanner 类（helios-oss、megagecko-pool-fetcher 等）

### 借鉴要点（来自调研）

- 双路径：链上 `getProgramAccounts` / `programSubscribe` 解析 Raydium/PumpSwap 账户；第三方 API（GeckoTerminal/DEX Screener）直接取池。
- 模型区分：token 以 mint 唯一；pool 以 pair+DEX+programId+地址标识；一币多池用多对多关联，按流动性选主池。
- 去重/状态/归档/续跑：地址唯一键；`status` + `provenance`（live/backfill）；reaper 将低流动性置 INACTIVE；D1 存 `last_slot` 游标续跑。

### 细化方向

- 发现 CEX USDT 现货交易对并过滤杠杆/锚定/低流动产品；发现 Solana Token 与 Pool，token/pool 分别建模并建关联表。
- 以 Cron 轮询 + `getProgramAccounts`（用 `dataSize`/`memcmp`/`dataSlice` 缩小返回）+ V2 分页替代 WS 订阅；游标落 D1。
- 实现去重、状态变化、归档、断点续跑；`provenance` 区分实时与回填。

### 数据模型增量

`token`、`pool`、`token_pool`（多对多，含 is_primary）、`discovery_cursor`（source、last_slot/offset）、`lifecycle_event`（状态变化）。

### 任务与验收要点

F：CEX 交易对发现 → Solana token/pool 发现 → 关联与去重 → 生命周期/归档 → 游标续跑 → reaper 低流动性归档。
验收：候选可持续发现更新；重复发现不产生重复实体；一币多池关系正确；生命周期可追踪；断点可从游标恢复。

### Workers 适配约束

无长连接；RPC 限流队列 + 退避；GeckoTerminal 约 30 次/分需延时；`getProgramAccounts` 数据量大，务必过滤与切片。

## 4. v0.4.0 — Risk Engine（风险证据与规则引擎）

参考项目：RugCheck（Rust）、Scout 类（rugguard-scout）

### 借鉴要点（来自调研）

- 风险项：Mint/Freeze Authority（活跃即 DANGER）、Token-2022 扩展（未知扩展 WARNING）、Supply（0 WARNING）、Top10 持仓集中度（≥50% WARNING、≥80% DANGER）、Metadata（仅信息）。**LP 锁/流动性不检测，明确记 `not_checked`**。
- 分级：RugCheck `Safe<Warning<Danger` 取最大；Scout `PASS 0–29 / CAUTION 30–59 / AVOID 60+`；权威三态 `live/revoked/unverified`，unverified 加不确定惩罚。
- 证据：`RiskFinding{rule,points,detail,source}` + `RiskReport{findings,sources_used,sources_missing}`，逐分可溯源。
- 缺口：Scout 规则硬编码于 `scoring.py`、版本仅靠 git，未数据表化——MemeLab 应改进为数据驱动规则。

### 细化方向

- Solana：Mint/Freeze Authority、Supply、Largest Accounts/持仓集中度、流动性、可验证 LP 信息；CEX：上市状态、价差、订单簿深度、成交量、波动。
- 统一风险输出 `PASS/WARNING/REJECT/UNKNOWN`；**缺失数据强制 WARNING/UNKNOWN，禁止推断为 PASS**；硬性拒绝（authority 活跃）优先于综合分。
- 规则数据化：`rules(id,code,severity,points,threshold,source,version,enabled)` + `rule_sets(version,effective_at)`；纯函数评分，评估写入 `evaluations` + `evidence`。

### 数据模型增量

`rule`、`rule_set`、`risk_evaluation`、`risk_evidence`（含 observed、source、explanation）、`not_checked` 记录。

### 任务与验收要点

F：风险项采集 → 规则表与版本 → 评分纯函数 → 硬性拒绝闸门 → 证据落库 → CEX 风险补充。
验收：规则有版本；结果可解释可追溯；数据缺失/异常不标记 PASS；not_checked 如实披露。

### Workers 适配约束

规则版本化加载（可缓存于 KV）；评分纯函数无副作用；RPC 数据切片降低体积；不引入链上重依赖。

## 5. v0.5.0 — Scoring & Signals（评分与信号）

参考项目：Freqtrade

### 借鉴要点（来自调研）

- `IStrategy`（INTERFACE_VERSION=3）：`populate_indicators` 唯一抽象方法；`populate_entry_trend`/`populate_exit_trend` 写信号列；信号枚举 + `enter_tag`/`exit_tag`。
- 去重：`process_only_new_candles` + 每对最后 K 线；confirm 闸门 `confirm_trade_entry/exit`。
- 权重/评分：Freqtrade 实为 hyperopt 参数（Int/Real/Categorical 等），非信号打分——MemeLab 需自建 Ring Score 语义。
- 影子运行：先记录信号产生时点与后续表现，不实际交易。

### 细化方向

- 建立市场专用特征适配层；实现 Ring Score、Confidence、权重配置与策略版本（参考 v0.4.0 规则表做法）。
- 买卖信号 + 去重 + 拒绝原因 + 历史记录；`Confidence` 不得描述为上涨概率。
- 先影子运行：信号写入历史表并记录后续表现，供 v0.8.0 回测使用。

### 数据模型增量

`strategy_version`、`feature_snapshot`、`score_evaluation`、`signal`、`signal_outcome`（影子跟踪）、`reject_reason`。

### 任务与验收要点

F：策略接口契约 → 特征适配层 → Ring Score/Confidence → 权重与版本 → 信号生成/去重/confirm → 影子运行。
验收：相同输入+版本结果一致；每个评分有解释；Confidence 语义正确；信号可追溯行情快照；影子不产生交易。

### Workers 适配约束

策略为纯函数（输入特征 → 输出信号），无状态常驻；权重/版本存 D1/KV；不在请求中执行长计算。

## 6. v0.6.0 — Paper Trading（模拟交易闭环）

参考项目：Hummingbot + Freqtrade

### 借鉴要点（来自调研）

- 状态机：`PENDING_CREATE→OPEN→PARTIALLY_FILLED→FILLED/CANCELED/FAILED`，含 `PENDING_CANCEL`；`OrderUpdate` 改状态，`TradeUpdate` 按 `trade_id` 去重累加成交/费。
- 账本：`BudgetChecker` 锁余额；`TradeFee` = maker/taker% + flat_fee，区分成本/收益。
- 撮合：CEX 按盘口穿价逐档；AMM 无订单簿，按报价+滑点成交、txHash 轮询确认。
- 幂等：`client_order_id` 唯一、`trade_id` 去重、lost-order 限次；未终态不重提。

### 细化方向

- 模拟账户、资金流水、订单、成交、仓位；CEX 订单簿模型与 Solana AMM 模型分开。
- 纳入手续费、滑点、流动性限制、部分成交；止损、止盈、超时退出、仓位限制、账户对账。
- 幂等键 + 并发控制 + 审计记录防重复记账。**纯 PaperTrade + SIM_ONLY 守卫，杜绝真实交易路径**。

### 数据模型增量

`sim_account`、`ledger_entry`、`sim_order`（client_order_id 唯一）、`fill`（order_id+trade_id 唯一）、`position`、`audit_log`。

### 任务与验收要点

F：账户与账本 → 订单状态机 → CEX 撮合 → AMM 撮合 → 费用/滑点/部分成交 → 风控（止损止盈超时）→ 对账与审计 → SIM_ONLY 守卫。
验收：买卖/费用/余额/仓位/盈亏一致；重复任务不重复下单；交易可重放；**不存在真实交易执行路径**。

### Workers 适配约束

单事务内「锁余额→模拟成交→记账」；幂等键重放；D1 事务保证一致；禁 API key/Gateway/外网调用。

## 7. v0.7.0 — Dashboard（可视化管理）

参考项目：Cloudflare Templates（react-router-hono-fullstack、saas-admin、openauth、chanfana-openapi）

### 借鉴要点（来自调研）

- 结构：Vite/React 与 Worker 同仓，`main=worker/index.ts`、`assets=dist/client`、SPA fallback；Hono/React Router 单入口。
- 认证：Basic + timingSafe 比较、无 token 返回 403；Bearer/X-API-Token 封装；`success:false` 与空态处理。
- 测试：`cloudflareTest` + `readD1Migrations` + setup 迁移 + `SELF.fetch`（与 v0.1.0 一致）。

### 细化方向

- 交付 Overview、Markets、Tokens、Token Detail、Signals、Portfolio、Trade History、System Health、Settings 九类页面。
- 全部使用真实 API 数据，不用演示数据冒充生产状态；管理操作鉴权；桌面与移动端布局。
- 接入 v0.1.0 已定的类型化 API 客户端（openapi-ts 生成）；加载态、错误态（4xx 文案、5xx 重试 3 次）、离线提示齐备。

### 数据模型增量

无核心业务表；复用前序版本数据。可选 `dashboard_preference`（用户设置）。

### 任务与验收要点

F：壳层与路由 → API 客户端集成 → 九个页面 → 鉴权 → 响应式 → 错误/空态 → 集成测试。
验收：关键业务数据可查看；信号/风险/交易有追溯入口；参数修改受权限保护；无伪造数据。

### Workers 适配约束

沿用 v0.1.0 D1/API 与文档页 Access 保护决策；Dashboard 来源进 CORS 白名单，生产禁通配。

## 8. v0.8.0 — Backtesting（历史回测与分析）

参考项目：Freqtrade + PortfolioBench

### 借鉴要点（来自调研）

- 防泄漏：信号列 `.shift(1)`、以旧信号在当根 candle 成交并 drop 首行；`startup_candle_count` 裁剪；TimeRange 切分、recursive/lookahead 分析。
- 指标：收益率、胜率、Profit Factor = Σ盈/|Σ亏|、最大回撤 = cumsum−cummax、持仓时间、交易次数、资金曲线。
- PortfolioBench：「策略×资产×周期」矩阵 + 1/N 等权基线；总/年化收益、Sharpe=mean/std·√365、Sortino、Calmar、最大回撤、胜率、盈亏比、交易数；组合收益 = Σwₜ₋₁·rₜ、净值 cumprod；`weights.shift(1)` 防前视。**Alpha/Beta 未实现，不杜撰**。

### 细化方向

- 导入历史行情与风险快照；历史信号重建与成交模拟；纳入费用、滑点、流动性、失败成交。
- 输出收益率、胜率、Profit Factor、最大回撤、持仓时间、交易次数、资金曲线；补充 Sharpe/Sortino/Calmar 与 1/N 基线对比。
- 时间切分与滚动验证防未来数据泄漏与幸存者偏差；报告披露数据覆盖与限制。

### 数据模型增量

`backtest_run`（策略版本/参数/数据范围）、`backtest_trade`、`equity_curve`、`backtest_report`（JSON）；历史 OHLCV 复用 v0.2.0 表。

### 任务与验收要点

F：历史数据整理 → 信号重建 → 成交模拟 → 指标计算 → 基线对比 → 时间切分/滚动验证 → 报告。
验收：同数据+策略结果一致；报告披露覆盖与限制；无明显未来数据泄漏；指标口径有定义。

### Workers 适配约束

D1 存 OHLCV；Worker 用纯 TS 逐根循环计算，去 numpy/scipy/Optuna；长回测拆批 `waitUntil`；报告 JSON→HTML。

## 9. v0.9.0 — Hardening & Beta（稳定性与 Beta）

参考项目：Cloudflare 官方模板及测试示例

### 借鉴要点（来自调研）

- `cloudflareTest` + `readD1Migrations` + setup 迁移 + `SELF.fetch`；单测用 `waitOnExecutionContext`。
- 运维：observability/tail、`/health`、`ctx.waitUntil`；Rate Limiting（DO/KV）、Queue/Workflow 幂等重试、D1 迁移 predeploy。

### 细化方向

- 任务幂等、租约/并发控制、断点恢复；API 限流、退避、熔断、安全暂停。
- D1 索引、清理、备份恢复演练；Worker CPU、D1 读写、存储、外部 API 用量监控。
- 安全审查、运行手册、7–30 天观察。

### 数据模型增量

`task_lease`（租约）、`circuit_breaker_state`、`rate_limit_counter`、`incident_log`、`resource_usage_sample`。

### 任务与验收要点

F：幂等与租约 → 断点恢复 → 限流/熔断/暂停 → 索引与清理 → 备份恢复演练 → 监控告警 → 安全审查 → 运行手册 → Beta 观察。
验收：无无法解释的账户差异；故障可恢复或安全暂停；资源消耗可观测；备份恢复可验证；Beta 记录完整；符合已确认免费额度。

### Workers 适配约束

强顺序/限流场景评估 Durable Object；监控走 observability + tail + 用量采样；不引入付费附加服务。

## 10. 关键风险与开放问题

- **成本与配额**：RPC 与聚合 API 的免费额度是全程最大不确定性。每版引入新外部调用前须核对配额并记录；可能超额先暂停报告，不自动升级。
- **Solana RPC 稳定性**：`getProgramAccounts` 数据量大、限流严格，v0.3.0 的发现完整度依赖服务商策略，需在 v0.3.0 早期做可行性验证（spike）。
- **规则/策略版本治理**：RugCheck/Scout 的规则版本化是调研发现的缺口，MemeLab 若做好数据表化版本管理，将成为差异化优势；需在 v0.4.0 定型。
- **模拟与真实的边界**：v0.6.0 与 v0.9.0 必须反复验证无真实交易路径、无私钥/API Secret 存储；PaperTrade 与 SIM_ONLY 守卫是硬性验收项。
- **回测可信度**：v0.8.0 的防泄漏与幸存者偏差处理决定结果可用性；应优先保证口径正确，再谈收益高低。
- **Dashboard 来源**：v0.7.0 依赖生产域名确定后才能正确配置 CORS 与 Access；该决策在 v0.1.0 实施约束中仍待确认。

## 11. 与冻结基线的关系

本文所有内容均为**实现层细化**，未改变 `ROADMAP.md` 的版本顺序、阶段依赖、发布门槛与安全红线。新增的具体技术选择（如规则表、租约表、Durable Object 限流评估）为建议方案，若与后续实际选型冲突，按 `ROADMAP.md` 第 8 节创建 ADR 后更新本文与路线图，不得静默修改冻结基线。
