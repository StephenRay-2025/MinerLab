# MemeLab v0.2.0 — Market Data 阶段计划

- 阶段：v0.2.0 Market Data
- 状态：已实施（待验收）
- 基线：`ROADMAP.md`（冻结版）、`ADR-0001`（已接受）
- 上游依赖：v0.1.0 Foundation（已建骨架、D1 迁移、Cron、统一信封、测试范式）
- 交易安全边界：仅采集公共只读行情；不接账户/下单接口、不存 API Secret、无付费 API

## 1. 阶段目标

接入 CEX（Binance、Bitget）与 Solana 侧（DEX Screener、GeckoTerminal、Solana RPC）公共行情，建立统一数据模型、数据质量状态、错误分类与限流退避，为后续发现/风险/评分/回测提供可信数据底座。

## 2. 范围

### 必须交付（P0）

1.  `Provider` 抽象接口与 `describe()` 能力声明（方法集、cost、限流阈值）。
2.  5 个只读 Provider：Binance、Bitget、DEX Screener、GeckoTerminal、Solana RPC。
3.  统一行情模型（Ticker/OHLCV/OrderBook/Trade）与 symbol 归一化，落在 `packages/contracts`。
4.  原始响应脱敏留存与 `quality`（fresh/stale/invalid）数据质量状态。
5.  超时、限流（时间戳 + cost + 退避）、错误分类（typed error）、`RateLimitExceeded` 快速失败。
6.  Cron 抓取 + `waitUntil`，行情与调用日志写入 D1。
7.  `source_status` 从 `not_configured` 升级为真实健康状态。
8.  各 Provider 独立测试与解析单测。

### 可选交付（P1）

- KV 热缓存最近 Ticker，降低重复调用。
- 数据质量看板的最小 API（供 v0.7.0 Dashboard 预研）。

### 明确不做（Out of Scope）

- 账户/下单/资金接口；API Key 管理。
- 代币发现、风险、信号、交易逻辑。
- 付费行情 API、WebSocket 长连接、完整 CCXT 依赖。

## 3. 架构决策（依据 ADR-0001）

- 轻量只读 Provider 抽象，不引入完整 CCXT；借鉴其接口契约、标准模型、错误分类。
- 限流为 Workers 友好的「时间戳判断 + 指数退避 + cost 权重」，无常驻队列。
- 统一模型为后续所有版本复用，避免数据模型分叉。

## 4. 数据模型增量

- `market_ticker`、`ohlcv_candle`、`orderbook_snapshot`、`trade_sample`、`provider_call_log`（source/端点/cost/耗时/错误码）。
- 沿用 v0.1.0 的 `source_status`、`job_runs`、`system_events`。

## 5. 任务拆分与顺序

---

序 ID 任务 依赖 完成证据

---

1 M001 定义统一行情模型与 symbol 归一化 无 contracts 类型 + 单测
2 M002 实现 Provider 抽象与 describe M001 接口契约 + 单测
3 M003 实现 Binance Provider M002 真实响应解析单测
4 M004 实现 Bitget Provider M002 真实响应解析单测
5 M005 实现 DEX Screener / GeckoTerminal M002 聚合响应解析单测
6 M006 实现 Solana RPC 基础 Provider M002 连接与基础查询测试
7 M007 限流/退避/超时/错误分类 M002 fail-fast 与重试测试
8 M008 Cron 抓取与 D1 落库、质量状态 M003–M007 job_runs + 行情落库记录
9 M009 source_status 健康升级与文档验收 全部 集成测试 + ACCEPTANCE

---

## 6. 测试计划

- 单元：各 Provider 响应解析、symbol 归一化、错误映射、限流计算、quality 判定。
- 集成（真实 Worker + 隔离 D1，复用 `cloudflareTest`/`SELF.fetch`）：行情落库、source_status 升级、上游故障受控、无效数据不入有效行情。
- 构建：`format:check`、typecheck、`wrangler deploy --dry-run`、Vitest 全绿。

## 7. 验收清单

- [ ] 5 个 Provider 可独立测试，解析有单测。
- [ ] 统一模型与归一化可用，下游无需重复适配。
- [ ] 无效数据不进入有效行情；上游故障不致任务崩溃。
- [ ] 限流/退避/错误分类符合 ADR-0001；无付费 API 依赖。
- [ ] `source_status` 反映真实健康度；原始响应脱敏留存。
- [ ] 文档五件套与 Git Tag `v0.2.0`（验收通过后）完成。

## 8. 成本与安全约束

沿用跨 ADR 红线：零新增付费成本；公共 API 限流/额度不足先暂停上报；不存 API Secret；不接账户/下单路径。
