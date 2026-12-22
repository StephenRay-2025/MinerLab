# v0.9.0 测试报告

- 日期：2026-12-22
- 阶段：v0.9.0 Hardening & Beta
- 环境：本地 Node / pnpm / Cloudflare Workers Vitest pool（`cloudflare:test` + 真实 D1）
- 范围：并行线程 B 的独占文件；未执行全量测试与 `pnpm install`（由主线程统一执行）

## 执行命令与结果

| 命令                                                                                                                                            | 结果                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `pnpm -C apps/worker exec vitest run --config tests/vitest.config.mts tests/unit/hardening.test.ts tests/integration/hardening-service.test.ts` | 通过：2 文件 / 22 用例 |
| `pnpm -C apps/worker exec tsc --noEmit -p tsconfig.json`                                                                                        | 通过：0 错误           |
| `pnpm exec prettier --write <本线程独占文件>`                                                                                                   | 通过                   |

## 用例覆盖

### 单元测试（16 项，`tests/unit/hardening.test.ts`）

- 租约：首次授予、有效租约不抢占、幂等键重复拒绝、过期接管、仅持有者可续期/释放、非法 TTL 拒绝。
- 断点恢复：游标只进、NaN/回退不推进。
- 熔断：CLOSED→OPEN→HALF_OPEN→CLOSED、探针失败立即重开、默认阈值。
- 限流：固定窗口计数、超限拒绝与重试等待、窗口到期重置、零配额拒绝。
- 安全暂停：状态缺失时采集类任务失败安全跳过、健康探针豁免、恢复后放行。
- 清理：四表计划、批量上限、ID 分块、非法保留窗口拒绝。
- 脱敏：Bearer / sk- / api_key 模式与长度截断。

### 集成测试（6 项，`tests/integration/hardening-service.test.ts`，真实 D1）

- 租约互斥、续期版本递增、过期接管、释放后状态保留。
- 连续失败触发熔断打开与全局安全暂停；采集任务跳过、健康探针可用；冷却后半开探针成功恢复 CLOSED 并解除暂停。
- 备份导出→清空→非破坏性恢复→行数与关键字段一致。
- 资源采样落库字段一致；`/health` 报告 schema 合法、降级状态正确、响应不含密钥模式；`/api/v1/hardening/status` 摘要含最近 PAUSE 事件。
- 清理 dry-run 不删除、实际分批删除只清理旧行。
- `runResumable` 失败保留游标、成功后推进、回退拒绝。

## 未覆盖 / 遗留

- 主线程全量集成验证已通过：`pnpm format:check`、`pnpm -r --if-present typecheck`、`pnpm test`（worker 19 文件 / 133 用例 + dashboard 1 文件 / 5 用例全绿）、`pnpm schema`（16 路径）、`pnpm build:dashboard`、本地 D1 8 段迁移；curl 冒烟 `/health`（扩展摘要）、`/api/v1/hardening/status`、`/api/v1/incidents` 均返回 200。
- 集成修正：v0.1.0 `tests/integration/api.test.ts` 原断言 `/health` 严格等于 `{status:"ok"}`，已按 v0.9.0 扩展契约更新为校验 `status/checkedAt/leaseOrPause/circuit`（保留向后兼容）。
- 未在真实生产 D1 上做远程备份恢复演练；步骤与验证标准见 `docs/operations/BACKUP_RESTORE.md`。
- Beta 观察 7–30 天尚未运行，见 `docs/phases/v0.9.0/BETA_OBSERVATION.md`；不填造数据。
