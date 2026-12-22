# v0.9.0 变更记录

## 2026-12-22 — Hardening & Beta 实施完成（待验收）

依据 `ADR-0008`（已接受）与 `PLAN.md`，完成稳定性加固的基础设施、端点、测试与运维文档。交易安全边界不变：不引入真实交易路径、私钥或付费依赖。

### 契约与迁移

- `packages/contracts/src/hardening.ts`：新增租约、熔断、限流、安全暂停、事件、资源采样、健康报告与备份快照的 Zod schema/类型；无任何密钥或真实交易字段。
- `apps/worker/migrations/0008_hardening.sql`：新增 `task_lease`、`circuit_breaker_state`、`rate_limit_counter`、`incident_log`、`resource_usage_sample` 五表及索引；补充 `job_runs(started_at)`、`signal(created_at)`、`provider_call_log(source, observed_at)` 索引（现有列名为 `source`/`observed_at`，无 `source_id`/`created_at`）。无 Durable Object 绑定、无付费服务。

### Worker 基础设施

- `src/hardening/lease.ts` + `src/repositories/hardening.ts`：纯决策 + D1 条件更新实现租约获取/续期/释放/过期回收；`idempotency_key` 唯一约束防重复执行。
- `src/hardening/resume.ts`：统一游标包装，复用 `discovery_cursor` 只进语义；失败保留位点、成功后推进。
- `src/hardening/circuit-breaker.ts` / `rate-limit.ts` / `safety-pause.ts`：CLOSED→OPEN→HALF_OPEN→CLOSED 状态机、跨请求窗口计数、全局安全暂停（状态异常按已暂停处理，健康探针豁免）。熔断打开自动暂停相关任务，恢复后自动解除。
- `src/hardening/cleanup.ts`：按保留窗口 dry-run 统计与分批删除；PAUSE/RESUME 事件永不清理。
- `src/hardening/backup.ts`：D1 白名单表 JSON 快照导出与非破坏性恢复（校验版本、行数与关键字段，只 INSERT OR IGNORE）。
- `src/hardening/monitoring.ts` + `src/services/hardening-service.ts`：执行耗时（CPU 代理）、D1 读写行数、外部调用计数采样；事件文案脱敏落库；统一服务门面。
- `src/endpoints/health.ts`：`/health` 在 `{ok,data,meta}` 信封内保持 `status`，新增 `checkedAt`、`leaseOrPause`、`circuit` 摘要，D1 异常降级 `degraded`。
- `src/endpoints/hardening.ts`：新增 `HardeningStatusEndpoint`（`GET /api/v1/hardening/status`）与 `IncidentsEndpoint`（`GET /api/v1/incidents`），可由主线程在 `index.ts` 注册。

### 测试与文档

- `tests/unit/hardening.test.ts`：16 项纯函数单测；`tests/integration/hardening-service.test.ts`：6 项真实 D1 集成测试。
- 新增 `docs/operations/RUNBOOK.md`、`SECURITY_REVIEW.md`、`BACKUP_RESTORE.md`、`docs/phases/v0.9.0/BETA_OBSERVATION.md` 及五件套。
- Beta 观察尚未运行，如实标注「待 Beta 运行」，不填造数据。
