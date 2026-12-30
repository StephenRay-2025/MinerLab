# ADR-0014：G4 出口回推与熔断状态联动闭环（含 G3×G4 数据链质量闸）

- 日期：2026-12-30
- 状态：已接受（Accepted）
- 关联：`AlphaEngine/CHARTER.md` §2/§3（G4 DoD）、ADR-0010（Actions 出口采集与 HMAC 回推）、ADR-0013（G3 组合风控与 Kill Switch）
- 影响阶段：AlphaEngine G4；与 G3 组合限额形成同一闭环

## 1. 背景与问题

ADR-0010/0011 已实现「GitHub Actions 出口采集 → HMAC 回推 → Worker 落库」，但回推与熔断/风控的联动存在三处确定性缺口：

1. **失败回推不驱动熔断**：`kind="failure"` 仅写 `provider_call_log` 与 `source_status`，Worker 侧按源熔断失败计数不增长，因此 Actions 出口持续失败时数据链断裂在 Worker 侧不可见，也不会进入熔断状态机。
2. **陈旧/无效回推也会关闭熔断**：`recordEgressRecovery` 无条件把熔断置为 CLOSED 并解除安全暂停，若回推携带陈旧或 `invalid` 质量的数据，会把仍不可用的上游误判为已恢复。
3. **数据链状态未进入交易决策**：组合风控只看账户与仓位，不知道当前是否还有任何可用行情源；数据链整体断裂时仍允许新增买入。

## 2. 决策

1. **失败即计数（按源，不升级为全局停机）**：新增 `HardeningService.recordEgressFailure(key, errorCode)`，对 `provider:{source}` 熔断累计失败次数并写 `FAILURE`/`CIRCUIT_OPEN` 事件；**单源失败不写全局安全暂停**，整体停机仍由全局熔断、Kill Switch 与数据链质量闸负责，避免一个源故障拖垮全部采集与信号任务。
2. **仅有效且未过期的回推允许恢复**：`isFreshEgressTicker(ticker, observedAt, now)` 要求 `quality !== "invalid"` 且 `now - observedAt <= 10 分钟`；过期或无效回推按失败处理（`STALE_EGRESS_TICKER` / `INVALID_EGRESS_TICKER`），不关闭熔断。时间戳晚于当前时刻视为采集端时钟偏移，不据此拒绝。
3. **数据链质量闸进入组合风控（G3×G4 闭环）**：`evaluatePortfolioRisk` 新增 `dataChainHealthy` 输入与稳定原因码 `DATA_CHAIN_UNAVAILABLE`。当所有已纳入监控的源都不可用时，禁止新增 BUY、允许 SELL 减仓；任一源恢复为 healthy 后自动放行。未配置任何监控源时视为「无数据链可判定」，不阻断（不臆造断链）。
4. **可观测**：`getSourceHealthSummary` 与 `countProviderCallsSince` 提供真实计数；新增 `GET /api/v1/egress/link`（Access 保护）返回最近回推时间、24h 成功/失败计数、数据链分布与各源熔断状态；`PortfolioRiskStatus.metrics.dataChainHealthy` 暴露闸门状态。
5. **红线不变**：`SIM_ONLY` 守卫、真实交易黑名单、密钥管理与 Access 保护范围均未改动；本决策不引入新的外部依赖或付费服务。

## 3. 验证与回滚

- **确定性测试**：新增 1 项纯函数用例（数据链闸：BUY 拒绝、SELL 放行）、3 项真实 D1 集成用例（失败回推计数且不全局暂停、过期回推不关闭熔断、数据链全 down 时 BUY 被拒且恢复后放行）、1 项出口联动端点用例；全仓 **205 用例全绿**（worker 200 + dashboard 5）。
- **生产验证**：`/api/v1/egress/link` 经 Access 返回 302；`/health` 保持 200；Actions 定时运行全部 success；`source_status` 与 `circuit_breaker_state` 计数与运行日志一致。
- **回滚**：移除 `ingest.ts` 中 `recordEgressFailure`/新鲜度分支与 `preTradeCheck` 的 `dataChainHealthy` 传参即可回到 ADR-0010 行为；无数据库结构变更，无需回滚迁移。
