# ADR-0008: 稳定性采用幂等租约 + 限流熔断 + 可观测性，评估 Durable Object

- **状态**：已接受（Accepted）
- **日期**：2026-12-21
- **影响版本**：v0.9.0 Hardening & Beta
- **决策者**：项目所有者（2026-12-22 确认接受）
- **相关 ADR**：ADR-0002（发现任务幂等）、ADR-0005（交易幂等）

## 1. 上下文（Context）

v0.9.0 需实现任务幂等、租约/并发控制、断点恢复、API 限流、退避、熔断、安全暂停、数据库索引/清理/备份恢复演练、资源监控、安全审查与 7–30 天 Beta 观察。冻结红线要求：资源消耗符合已确认免费额度、无未经批准的付费依赖、故障可恢复或安全暂停。V0.2–v0.8 已积累多个 Cron 与外部调用，需要统一的稳定性基础设施。

## 2. 决策（Decision）

我们将建立**统一的稳定性基础设施**：

- `task_lease` 表实现租约/并发控制，配合断点游标（ADR-0002）实现幂等与恢复；`circuit_breaker_state` 与 `rate_limit_counter` 实现熔断与限流，支持安全暂停。
- 监控以 Cloudflare observability/tail + 资源用量采样（`resource_usage_sample`）为主，沿用 request ID 贯穿的结构化日志；`/health` 扩展为健康检查。
- 对强顺序/严格限流场景（如全局单一租约、精确限流），**评估引入 Durable Object**；是否引入须另开 ADR 并经成本确认，不在本 ADR 中直接批准。
- 完成 D1 索引、清理、备份恢复演练与运行手册，Beta 观察 7–30 天。

## 3. 变更原因（Rationale）

- 调研（`cloudflare/templates`、`workers-sdk` 测试示例）确认 `cloudflareTest`/`SELF.fetch`、observability/tail、`ctx.waitUntil`、Rate Limiting/DO/KV 限流、Queue/Workflow 幂等重试是官方实践。
- 前序版本的幂等需求（发现、交易）分散，统一到租约/熔断基础设施可避免重复实现。
- Durable Object 有成本与复杂度，必须先评估再单独决策，符合「零新增成本」与变更控制要求。

## 4. 后果（Consequences）

### 正面

- 故障可恢复或安全暂停；资源消耗可观测；备份恢复可验证。
- 统一基础设施减少各版本重复造轮子。

### 负面 / 代价

- 租约/熔断/限流增加状态表与测试复杂度。
- 若最终引入 Durable Object，会增加成本与运维复杂度，需单独 ADR 批准。

## 5. 成本影响（Cost Impact）

- **本 ADR 不引入新增付费成本**：限流/租约先用 D1/KV（免费额度内）。
- Durable Object 仅评估，若超出免费额度或需付费，必须先暂停并上报，另开 ADR 经项目所有者批准后方可引入。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.9.0 范围或发布门槛，**否**。
- 与 ADR-0002/0005：为其幂等需求提供统一租约基础设施。
- 与 v0.1.0 骨架：沿用 observability、`job_runs`、`/health`、统一日志与 request ID；`cloudflareTest` 测试范式一致。

## 7. 回滚方案（Rollback）

- 触发条件：租约/熔断引入新问题，或资源消耗超出已确认额度。
- 回退步骤：可逐个关闭熔断/限流开关（安全失败优先），租约退化为单实例串行；若引入 DO 后成本超限，回退到 D1/KV 方案。
- 数据兼容：状态表以增量迁移扩展，不改写历史执行记录。

## 8. 备选方案（Alternatives Considered）

- **直接引入 Durable Object 做全局租约与限流**：否决（作为本 ADR 的直接决策）——成本与复杂度未确认；保留为需单独 ADR 的备选。
- **不设熔断仅靠重试**：否决——上游持续故障时重试会放大流量，不满足「安全暂停」要求。

## 9. 验收关联

v0.9.0 `TEST_REPORT.md` / `ACCEPTANCE.md`：无无法解释的账户差异；故障可恢复或安全暂停；资源消耗可观测；备份恢复可验证；Beta 运行记录完整；符合已确认免费额度；无未经批准付费依赖。
