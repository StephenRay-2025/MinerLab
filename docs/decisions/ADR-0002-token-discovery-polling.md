# ADR-0002: 代币与交易池发现采用 Cron 轮询 + D1 游标，不用长连接 WS

- **状态**：已接受（Accepted）
- **日期**：2026-12-21
- **影响版本**：v0.3.0 Discovery
- **决策者**：项目所有者（2026-12-22 确认接受）
- **相关 ADR**：ADR-0001（依赖其统一行情模型）

## 1. 上下文（Context）

v0.3.0 需发现 CEX USDT 现货交易对与 Solana Token/Pool，支持一币多池、去重、状态变化、归档、断点续跑。调研发现主流实现（如 `daniel-czar/helios-oss`）依赖 `programSubscribe` / WebSocket 长连接监听链上事件。Cloudflare Workers 不支持常驻长连接，单次调用有 CPU 与时限上限，直接照搬不可行。

## 2. 决策（Decision）

我们将采用 **Cron 定时轮询 + D1 持久化游标** 替代 WS 流式监听：

- Token 以 mint 为唯一键，Pool 以 (pair + DEX + programId + 地址) 标识，二者分别建模并建立多对多关联 `token_pool`，按流动性标记主池。
- 链上路径用 `getProgramAccounts`（配合 `dataSize` / `memcmp` / `dataSlice` 缩小返回体）或 V2 分页；第三方路径用 GeckoTerminal / DEX Screener API。
- 发现进度以 `last_slot` / offset 游标落 D1（`discovery_cursor` 表），支持断点续跑；`provenance` 区分 live/backfill；低流动性池由 reaper 置为 INACTIVE 归档。

## 3. 变更原因（Rationale）

- 调研确认双路径（链上订阅 + 第三方 API）是主流，但 WS 长连接与 Workers 运行模型不兼容。
- 轮询 + 游标把「持续监听」转化为「可恢复的批处理」，天然满足断点续跑与幂等要求，且与 v0.1.0 已建立的 Cron/`job_runs` 范式一致。
- `dataSlice`/`memcmp` 过滤是控制 RPC 数据量与成本的关键，必须显式设计。

## 4. 后果（Consequences）

### 正面

- 发现过程可恢复、可审计，重跑不产生重复实体（地址唯一键）。
- 一币多池关系正确，生命周期可追踪。

### 负面 / 代价

- 新币发现存在轮询间隔级延迟，非实时。
- `getProgramAccounts` 仍受 RPC 限流影响，完整度依赖服务商策略，需早期做可行性验证（spike）。

## 5. 成本影响（Cost Impact）

- **不引入新增付费成本**，但 RPC 调用量是主要消耗点。
- GeckoTerminal 约 30 次/分需延时控制；RPC 调用需退避。若免费额度不足或限流加剧，先暂停并上报，不自动升级付费 RPC。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.3.0 范围或阶段顺序，**否**。
- 与 ADR-0001：复用统一行情模型与错误分类。
- 与 v0.1.0 骨架：复用 Cron 触发、`job_runs` 记录、D1 迁移与统一响应信封。

## 7. 回滚方案（Rollback）

- 触发条件：RPC 限流导致发现完整度不可接受，或游标方案出现一致性缺陷。
- 回退步骤：可临时降低轮询频率或关闭单一发现路径；游标表结构以增量迁移扩展，`provenance` 字段允许重放 backfill。
- 数据兼容：已发现的 token/pool 与关联表保留，回滚不删除实体，仅停止新增。

## 8. 备选方案（Alternatives Considered）

- **WS / programSubscribe 长连接**：否决——Workers 无常驻连接能力，与平台模型冲突。
- **仅用第三方 API 不做链上发现**：否决——会遗漏未被聚合平台收录的新币，不满足「双市场代币发现」范围。

## 9. 验收关联

v0.3.0 `TEST_REPORT.md` / `ACCEPTANCE.md`：候选可持续发现更新；重复发现不产生重复实体；一币多池关系正确；生命周期可追踪；断点可从游标恢复。
