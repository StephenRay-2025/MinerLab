# D1 备份与恢复演练（v0.9.0）

- 原则：备份可验证、恢复非破坏性。`restoreBackup()` 只执行 `INSERT OR IGNORE`，不覆盖、不删除现有行。
- 快照内容：白名单表 `job_runs`、`provider_call_log`、`discovery_cursor`、`task_lease`、`circuit_breaker_state`、`rate_limit_counter`、`incident_log`、`resource_usage_sample`。不含密钥、绑定配置或真实交易数据。
- 校验：快照版本 `1`、表白名单、关键字段非空、JSON 安全类型；恢复后逐表重新计数并与快照比对。

## 1. 本地演练（可在 CI / 开发机执行）

1. 应用迁移：
   ```bash
   pnpm -C apps/worker exec wrangler d1 migrations apply DB --local
   ```
2. 运行备份恢复集成测试（真实 D1：导出→清空→恢复→行数与内容一致）：
   ```bash
   pnpm -C apps/worker exec vitest run --config tests/vitest.config.mts \
     tests/integration/hardening-service.test.ts
   ```
3. 手工留存 SQL 导出（按所用 wrangler 版本支持的命令）：
   ```bash
   pnpm -C apps/worker exec wrangler d1 export DB --local --output ./backup-local.sql
   ```
4. 关键表行数基线：
   ```bash
   pnpm -C apps/worker exec wrangler d1 execute DB --local \
     --command "SELECT 'task_lease' AS t, COUNT(*) AS n FROM task_lease UNION ALL SELECT 'incident_log', COUNT(*) FROM incident_log UNION ALL SELECT 'resource_usage_sample', COUNT(*) FROM resource_usage_sample;"
   ```

## 2. 远程演练（需项目所有者授权后执行）

1. 确认生产 `database_id` 已由占位值替换为真实 ID，并确认当前无进行中的迁移/发布。
2. 导出远程快照（仅留存，不改动线上）：
   ```bash
   pnpm -C apps/worker exec wrangler d1 export DB --remote --output ./backup-remote-<date>.sql
   ```
3. 在**隔离环境**（新建临时 D1 或本地清空实例）应用相同迁移版本 0008。
4. 使用应用级 `HardeningService.restoreBackup(snapshot)` 恢复，或把导出转换为 `INSERT OR IGNORE` 语句后在隔离环境执行；**禁止**对生产库执行 DROP/DELETE/REPLACE 覆盖。
5. 逐表比对行数与关键字段（示例）：
   ```sql
   SELECT resource_key, idempotency_key, status FROM task_lease ORDER BY resource_key;
   SELECT breaker_key, state, failure_count FROM circuit_breaker_state ORDER BY breaker_key;
   SELECT id, kind, severity, created_at FROM incident_log ORDER BY created_at DESC LIMIT 50;
   SELECT id, scope, task_key, duration_ms, external_calls FROM resource_usage_sample ORDER BY recorded_at DESC LIMIT 50;
   ```

## 3. 验证标准

| 项目     | 通过标准                                                                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 结构     | 快照 `version='1'`；8 张白名单表齐全；关键字段无空值。                                                                                         |
| 行数     | 恢复后每张表行数 ≥ 快照行数；隔离空库恢复后应完全相等。                                                                                        |
| 内容     | 抽样比对 `task_lease.idempotency_key`、`circuit_breaker_state.state`、`incident_log.kind`、`resource_usage_sample.external_calls` 与快照一致。 |
| 非破坏性 | 已有相同主键的行不被覆盖（跳过计数 > 0），无数据丢失。                                                                                         |
| 安全     | 快照与日志中不出现私钥、API Secret、Bearer token 或完整堆栈。                                                                                  |
| 可回滚   | 演练在隔离环境完成；生产库未被修改。                                                                                                           |

## 4. 记录与升级

- 每次演练登记：日期、环境、迁移版本、快照文件名/哈希、参与人、验证结论。
- 任一行数/内容不一致、出现敏感字段或需要对生产执行覆盖操作 → 判为失败，停止发布并按 `RUNBOOK.md` 升级。
- 当前状态：本地真实 D1 演练已通过；远程演练未执行（见 `KNOWN_ISSUES.md` K05）。
