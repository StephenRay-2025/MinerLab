# v0.9.0 Beta 观察预检报告与问题台账

- 日期：2026-12-22
- 环境：本地 `wrangler dev --port 8793` + 本地 D1（8 段迁移齐全），通过 `/cdn-cgi/local/scheduled` 手动触发 Cron
- 定位：**部署前预检**，不是 Beta 观察 Day 1；`BETA_OBSERVATION.md` 继续保持空白，不填入任何未发生的观测值
- 结论：健康/维护/加固基础链路正常；**发现 5 项真实问题（P1×3、P2×2）**，其中 4 项属代码缺口并列入修复台账，1 项属本地网络环境限制

## 1. 真实观测结果

| 检查点                       | 真实结果                                                                                                                        | 判定                   |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `/health`                    | 200，`status:"ok"`、`safetyPaused:false`、`activeLeases:0`、`openCount:0`                                                       | 通过                   |
| `*/15 * * * *` 健康巡检 Cron | 200 `ok`，`job_runs` 新增 `system-health-probe / success / 25ms`                                                                | 通过                   |
| `7 * * * *` 维护 Cron        | 200 `ok`，`resource_usage_sample` 新增 `cron/hardening.maintenance`，`duration_ms=26, d1_write_rows=1`                          | 通过                   |
| `/api/v1/hardening/status`   | 200，`status:"ok"`、`circuits:[]`、`rateLimits:[]`、`activeLeases:0`、`recentIncidents:[]`                                      | 通过                   |
| `/api/v1/incidents`          | 200，`[]`（预检期间未触发熔断或暂停）                                                                                           | 通过                   |
| `/api/v1/system/status`      | 200，`database.healthy`、`cron.lastRun=system-health-probe/success`                                                             | 通过                   |
| `*/2 * * * *` 市场采集 Cron  | **500 `exception`，耗时约 150 秒**；`job_runs` 记录 `market-ticker-collection / failed / ALL_SOURCES_FAILED / 150396ms`         | **失败（P1-2、P2-2）** |
| `provider_call_log`          | 6 次调用全部失败：binance/dex_screener/geckoterminal `REQUEST_TIMEOUT`，bitget/solana_rpc `NETWORK_ERROR`；`duration_ms` 全为 0 | **失败（P2-1）**       |
| `source_status`              | 5 个数据源全部降级为 `down`，`last_error_code` 如实记录，无伪造连接状态                                                         | 通过（保守化生效）     |

## 2. 问题台账

| 编号 | 等级 | 类别      | 现象与证据                                                                                                 | 根因                                                                                              | 修复方案                                                                                                                                                                            | 状态                   |
| ---- | ---- | --------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| P1-1 | P1   | 环境限制  | 5 个 Provider 全数 `REQUEST_TIMEOUT`/`NETWORK_ERROR`，`source_status` 全 `down`；Wrangler 提示代理环境变量 | 本地沙箱无外部行情/链上 API 出口                                                                  | 不可在本地修复；部署到 Cloudflare 边缘后重测联网冒烟与 Beta 观察                                                                                                                    | 环境限制（转部署验证） |
| P1-2 | P1   | 代码缺口  | `*/2` 返回 `500 exception`；`circuit_breaker_state`、`incident_log` 为空，`/health` 仍 `ok`                | v0.9.0 熔断/安全暂停服务已实现，但未接入 v0.2–v0.8 各 Cron；全源失败无事件与暂停联动              | `market-cron` 接入 `HardeningService`：入口 `assertTaskAllowed("COLLECTION")`、按源 `checkCircuit`、全源失败触发全局熔断与安全暂停并记录 `CIRCUIT_OPEN` 事件；Cron 受控结束不抛 500 | 已修复（2026-12-22）   |
| P1-3 | P1   | 可观测性  | 市场采集 `ALL_SOURCES_FAILED` 且 5 源全 `down` 后 `/health` 仍返回 `status:"ok"`                           | `/health` 仅汇总 Access/Circuit/D1，未检查近期 `job_runs` 失败率与 `source_status`                | 扩展 `getHealthReport` 与 `healthReportSchema`：统计最近 N 次任务失败与可用数据源数，连续失败或数据源全断时降级 `degraded`，只暴露计数                                              | 已修复（2026-12-22）   |
| P2-1 | P2   | 可观测性  | 6 条失败调用 `duration_ms` 全为 `0`，但 Cron 整体耗时 150 秒                                               | `market-cron` 给 `collectTickers` 传入固定 `now: () => now`，导致 `finishedAt - startedAt` 恒为 0 | `collectTickers` 用独立墙钟 `Date.now()` 计量耗时，保留 `now()` 的时间语义以维持测试确定性                                                                                          | 已修复（2026-12-22）   |
| P2-2 | P2   | 性能/成本 | 单轮市场采集 150396ms，且每 2 分钟重演                                                                     | 6 个目标串行重试、全断后无熔断抑制                                                                | 随 P1-2 全局熔断 + 安全暂停联动解决：暂停期间跳过采集、冷却后半开探针恢复，避免持续空转                                                                                             | 已修复（2026-12-22）   |

## 3. 无法在本地判定的 Beta 项

以下必须部署到 Cloudflare 生产环境后按 7–30 天实际运行填写，**本次不填造数据**：

- Cron 成功率与故障恢复/安全暂停的真实触发次数（`BETA_OBSERVATION.md` Day 1–30）。
- 生产 D1 读写、存储与 Worker CPU 是否符合免费额度。
- 生产 Cloudflare Access 策略与 CORS 实际域名是否生效。
- 生产 D1 远程备份恢复演练。
- 纯模拟账户 `ledger_entry` / `sim_order` / `position` 的线上对账一致性。

## 4. 文档级发现（已修正）

- 根 `README.md` 原停留在 v0.1.0 Foundation、15 项测试、4 个端点的旧描述，已更新至 v0.9.0 Beta 起点现状并指向 `docs/ACCEPTANCE_SUMMARY.md`。

## 5. 修复记录（2026-12-22）

| 编号        | 改动文件                                                                                                                                                    | 验证证据                                                                                                                                                                                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P1-2 / P2-2 | `src/scheduler/market-cron.ts`（安全暂停门禁、按源熔断、全源失败系统级熔断 + 事件 + 全局暂停）、`src/index.ts`（discovery/risk/signal Cron 统一暂停守卫）   | 本地复检：第一次触发 `*/2` **HTTP 200**（原 500），全源失败后 `circuit_breaker_state.market-collection=OPEN`、`incident_log` 新增 `CIRCUIT_OPEN` + `PAUSE`、`/health` 变 `degraded`；**第二次触发 HTTP 200、0.25 秒、零外部调用**（原 160 秒），`job_runs` 记 `skipped/SAFETY_PAUSE` |
| P1-3        | `packages/contracts/src/hardening.ts`（`dataChain`）、`src/services/hardening-service.ts`（`getHealthReport` 汇总 `source_status` 与最近 10 条 `job_runs`） | 本地复检：`/health` 由 `ok`（5 源 `not_configured`）转为 `degraded`（5 源 `down`），`dataChain.downSources=5`；集成测试确认 `not_configured` 初始态不误判为故障                                                                                                                      |
| P2-1        | `src/services/market-collector.ts`（独立墙钟 `Date.now()` 计量耗时）                                                                                        | 本地复检：`provider_call_log.duration_ms` 由全 0 变为真实值（binance 30639/30644ms、bitget 4301ms 等）；集成测试注入 25ms 延迟断言 `>=10ms`                                                                                                                                          |
| 测试        | `tests/integration/beta-preflight-fixes.test.ts`（新增 4 项）                                                                                               | 全量测试 worker 137 + dashboard 5 用例通过；`format:check` / typecheck / dry-run / schema 全绿                                                                                                                                                                                       |

**结论**：4 项代码缺口已修复并通过真实本地复检；P1-1 为本地网络环境限制，须部署到 Cloudflare 边缘后验证。

## 6. 后续顺序

1. 先修 P1-2（Cron 接入熔断/安全暂停）与 P1-3（`/health` 纳入采集健康度），再部署 Beta；否则 Beta 期间外部故障会重复产生 500 且健康探针漏报。
2. 顺带修 P2-1（`duration_ms` 异常路径计时）与 P2-2（熔断后减少无谓重试）。
3. 替换生产占位配置 → 远程迁移 → 部署 → 开始 7–30 天 Beta 观察。
