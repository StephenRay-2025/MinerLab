# v0.9.0 验收清单

- 阶段：v0.9.0 Hardening & Beta
- 状态：代码已验收（v0.9.0 Beta 起点；Beta 观察待实际运行）
- 依据：`ROADMAP.md` v0.9.0 完成定义、`ADR-0008`、`PLAN.md` 第 7 节
- 验收日期：代码层 2026-12-22（Tag `v0.9.0` 作为 Beta 观察起点）；Beta 层待部署运行

## 已实现项（代码与测试层）

- [x] H001 租约/幂等：`task_lease` + D1 条件更新，单测与真实 D1 互斥测试通过。
- [x] H002 断点恢复：统一游标包装复用 `discovery_cursor` 只进语义，失败保留位点、成功后推进。
- [x] H003 熔断/限流/安全暂停：状态机、跨请求窗口计数、全局暂停（故障安全失败优先）均通过测试。
- [x] H004 索引优化与数据清理：0008 补索引；dry-run 统计 + 分批删除，PAUSE/RESUME 事件保留。
- [x] H005 备份恢复演练：快照导出、校验、非破坏性恢复，真实 D1 行数与内容一致测试通过。
- [x] H006 资源监控与 `/health` 扩展：CPU 代理指标、D1 读写行数、外部调用计数采样；健康响应向后兼容且不泄露密钥。
- [x] H007 安全审查与运行手册：见 `docs/operations/SECURITY_REVIEW.md`、`RUNBOOK.md`。
- [x] 新增端点 `HardeningStatusEndpoint`（`GET /api/v1/hardening/status`）、`IncidentsEndpoint`（`GET /api/v1/incidents`）已注册到 `index.ts`；新增 `7 * * * *` 维护 Cron 执行过期租约回收与资源采样。
- [x] 主线程完成全仓回归与启动冒烟：133 worker + 5 dashboard 用例全绿，format / typecheck / dry-run / schema（16 路径）/ 8 段本地 D1 迁移 / dashboard build 全通过；curl 验证 `/health` 扩展、`/api/v1/hardening/status`、`/api/v1/incidents` 均返回 200 与统一信封。
- [x] v0.1.0 `/health` 旧测试断言已按 v0.9.0 扩展契约更新（保留 `status:"ok"` 向后兼容）。

## 待确认 / 未完成项

- [ ] Beta 运行记录完整（7–30 天）：未完成，当前为「待 Beta 运行」，见 `BETA_OBSERVATION.md`。
- [ ] 生产 `ALLOWED_ORIGIN` 占位域名替换为实际域名；生产 D1 `database_id` 替换为真实 ID。
- [ ] 项目所有者确认「无无法解释的账户差异；故障可恢复或安全暂停；资源消耗可观测且符合免费额度」的线上结论。
- [x] 创建 Git Tag `v0.9.0`（项目所有者授权，作为 Beta 观察起点；Beta 观察记录保持空白待运行）。

## 结论

v0.9.0 的代码、迁移、测试、安全审查与运行手册已就绪并通过全仓回归与启动冒烟，经项目所有者授权以 Tag `v0.9.0` 作为 Beta 观察起点。**Beta 观察（7–30 天）、线上稳定性结论与生产占位配置替换仍待实际部署后完成**，见 `BETA_OBSERVATION.md`；观察记录保持空白，不存在伪造数据或虚假勾选。v1.0.0 Stable 前须补齐上述待确认项。
