# ADR-0001: 采用轻量只读 Provider 抽象与统一行情模型（借鉴 CCXT）

- **状态**：已接受（Accepted）
- **日期**：2026-12-21
- **影响版本**：v0.2.0 Market Data（并为 v0.3.0–v0.8.0 提供数据底座）
- **决策者**：项目所有者（2026-12-22 确认接受）
- **相关 ADR**：无

## 1. 上下文（Context）

v0.2.0 需接入 Binance、Bitget 公共行情，以及 DEX Screener、GeckoTerminal、Solana RPC。冻结路线图要求：统一行情模型、原始响应留存策略、数据质量状态；超时、限流、退避重试、错误分类、数据源健康状态；无付费 API 依赖。运行平台是 Cloudflare Workers（无常驻进程、单次 CPU 时限、请求驱动），与 CCXT 这类为常驻 Node 进程设计的库存在根本差异。

## 2. 决策（Decision）

我们将自建一个**只读、轻量、可树摇（tree-shakeable）的 Provider 抽象**，而非引入完整 CCXT 依赖。每个 Provider 实现统一接口（`fetchTicker` / `fetchOHLCV` / `fetchOrderBook` / `fetchTrades`），返回统一 Zod 行情模型（Ticker/OHLCV/OrderBook/Trade，见开发方向文档 1.2）。限流用「时间戳判断 + 指数退避 + 单次 cost 权重」实现，遇 `RateLimitExceeded` 快速失败，5xx 最多 3 次退避重试。抓取由 Cron + `waitUntil` 驱动，结果写入 D1 并更新 v0.1.0 已有的 `source_status` 表。

## 3. 变更原因（Rationale）

- GitHub 调研（`ccxt/ccxt`）确认 CCXT 的 `Exchange` 接口契约、标准模型与错误继承树成熟，值得借鉴。
- 其 `Throttler` 依赖 `sleep` 与后台 loop、含 ws/secp256k1 等重依赖、覆盖 100+ 交易所——与 Workers 的 CPU 时限和包体积约束冲突，不能照搬。
- 统一模型是后续发现、风险、评分、回测的公共依赖，越早固化越能避免各版本数据模型分叉。

## 4. 后果（Consequences）

### 正面

- Provider 可独立测试；解析逻辑有单测覆盖。
- 上游故障被错误分类隔离，不会导致整个 Cron 任务崩溃。
- 统一模型让 v0.3.0 及以后无需再做数据适配层。

### 负面 / 代价

- 需自行维护 Binance/Bitget 的端点与字段映射，跟随上游 API 变更。
- 不覆盖 CCXT 的全交易所能力，若未来扩展新交易所需新增 Provider 代码。

## 5. 成本影响（Cost Impact）

- **不引入新增付费成本**。仅使用公共行情 API 与 Cloudflare 免费额度内资源。
- Cron 抓取频率与 D1 写入量需在免费额度内；若外部 API 限流或额度变化，先暂停并上报，不自动升级付费服务。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.2.0 范围、阶段顺序或发布门槛，**否**。
- 与 v0.1.0 骨架：复用统一响应信封、D1 迁移机制、`source_status` 表与 `cloudflareTest` 测试范式。
- 与后续 ADR：ADR-0002/0003/0004/0007 依赖本决策的统一行情模型。

## 7. 回滚方案（Rollback）

- 触发条件：公共 API 条款变化、免费额度不足、或模型设计被证明无法支撑下游。
- 回退步骤：Provider 按接口独立插拔，可逐个下线；统一模型以新增字段向后兼容方式演进，不删除既有字段；已落库原始响应保留，便于重解析。
- 数据兼容：D1 行情表采用增量迁移，不改写已应用迁移文件（遵循 v0.1.0 约束）。

## 8. 备选方案（Alternatives Considered）

- **直接引入完整 CCXT**：否决——常驻 Throttler、ws 与重依赖不兼容 Workers，包体积与 CPU 超限风险高。
- **每个 Provider 各自返回私有模型**：否决——会导致下游每个版本重复适配，数据口径不一致。

## 9. 验收关联

v0.2.0 `TEST_REPORT.md` / `ACCEPTANCE.md`：各数据源独立测试通过；行情解析有单测；无效数据不进入有效行情；上游故障不导致任务崩溃；`source_status` 反映真实健康度；无付费 API 依赖。
