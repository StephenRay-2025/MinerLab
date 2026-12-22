# v0.9.0 Beta 观察预检报告（本地可执行部分）

- 日期：2026-12-22
- 环境：本地 `wrangler dev --port 8793` + 本地 D1（8 段迁移齐全），通过 `/cdn-cgi/local/scheduled` 手动触发 Cron
- 定位：**部署前预检**，不是 Beta 观察 Day 1；`BETA_OBSERVATION.md` 继续保持空白，不填入任何未发生的观测值
- 结论：健康/维护/加固基础链路正常；**发现 5 项真实问题**，其中 P1 需在 Beta 部署前评估修复

## 1. 真实观测结果

| 检查点                       | 真实结果                                                                                                                        | 判定                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `/health`                    | 200，`status:"ok"`、`safetyPaused:false`、`activeLeases:0`、`openCount:0`                                                       | 通过                      |
| `*/15 * * * *` 健康巡检 Cron | 200 `ok`，`job_runs` 新增 `system-health-probe / success / 25ms`                                                                | 通过                      |
| `7 * * * *` 维护 Cron        | 200 `ok`，`resource_usage_sample` 新增 `cron/hardening.maintenance`，`duration_ms=26, d1_write_rows=1`                          | 通过                      |
| `/api/v1/hardening/status`   | 200，`status:"ok"`、`circuits:[]`、`rateLimits:[]`、`activeLeases:0`、`recentIncidents:[]`                                      | 通过                      |
| `/api/v1/incidents`          | 200，`[]`（预检期间未触发熔断或暂停）                                                                                           | 通过                      |
| `/api/v1/system/status`      | 200，`database.healthy`、`cron.lastRun=system-health-probe/success`                                                             | 通过                      |
| `*/2 * * * *` 市场采集 Cron  | **500 `exception`，耗时约 150 秒**；`job_runs` 记录 `market-ticker-collection / failed / ALL_SOURCES_FAILED / 150396ms`         | **失败（见 P1-1、P1-2）** |
| `provider_call_log`          | 6 次调用全部失败：binance/dex_screener/geckoterminal `REQUEST_TIMEOUT`，bitget/solana_rpc `NETWORK_ERROR`；`duration_ms` 全为 0 | **失败（见 P1-3）**       |
| `source_status`              | 5 个数据源全部降级为 `down`，`last_error_code` 如实记录，无伪造连接状态                                                         | 通过（保守化生效）        |

## 2. 发现的问题

### P1-1 本地环境无法访问外部行情/链上 API（环境限制，非代码缺陷）

- **证据**：5 个 Provider 全数 `REQUEST_TIMEOUT` 或 `NETWORK_ERROR`，`source_status` 全 `down`；Wrangler 提示检测到代理环境变量。
- **影响**：v0.2–v0.6 的真实联网冒烟、v0.8 的历史 K 线回填均无法在本地完成；Beta 观察必须部署到 Cloudflare 边缘环境执行。
- **对应已知问题**：各阶段 `KNOWN_ISSUES.md` 的 K01。

### P1-2 外部全源失败时 Cron 返回 500 且未触发熔断/安全暂停（代码缺口）

- **证据**：`*/2 * * * *` 返回 `500 exception`；`circuit_breaker_state` 仍为空、`incident_log` 为空、`/health` 仍为 `ok`。
- **影响**：违反 v0.9.0「故障可恢复或安全暂停、安全失败优先」与「不放大上游流量」目标。v0.9.0 的熔断/安全暂停基础设施已实现为独立服务与端点，但**尚未接入 v0.2.0 市场采集与各 Cron 任务**，属于「有能力、未联动」。
- **建议**：在 `market-cron` / 各采集 Cron 入口接入 `createHardeningService` 的 `assertTaskAllowed` + `recordCircuitFailure`，全源失败时记录 `incident_log` 并以受控降级结束，不抛出 500。

### P1-3 `/health` 未反映近期 Cron 失败与数据源全 down（可观测性缺口）

- **证据**：市场采集 `ALL_SOURCES_FAILED` 且 5 源全 `down` 后，`/health` 依旧返回 `status:"ok"`。
- **影响**：监控若只看 `/health` 会漏报采集全断；需要额外查询 `/api/v1/sources` 或 `job_runs` 才能发现。
- **建议**：`/health` 汇总最近 N 条 `job_runs` 失败率与 `source_status` 可用数，连续失败时返回 `degraded`（只暴露状态，不泄露错误细节）。

### P2-1 `provider_call_log.duration_ms` 在超时/网络异常路径记为 0

- **证据**：6 条失败调用均为 `"duration_ms": 0`，即使单次 Cron 整体耗时 150 秒。
- **影响**：无法按 Provider 定位真实耗时分布，削弱资源采样与限流调优依据。
- **建议**：在 `fetchJson` 的异常分支也测量并上报实际耗时到调用日志。

### P2-2 单源串行超时累积导致 150 秒 Cron 执行（性能与成本）

- **证据**：`market-ticker-collection` 单次 `duration_ms=150396`。
- **影响**：虽未突破 Workers 上限，但若外部持续不可达，后续每 2 分钟都会重演，浪费 CPU 与 D1 写入；熔断接入后可显著缓解。

## 3. 无法在本地判定的 Beta 项

以下必须部署到 Cloudflare 生产环境后按 7–30 天实际运行填写，**本次不填造数据**：

- Cron 成功率与故障恢复/安全暂停的真实触发次数（`BETA_OBSERVATION.md` Day 1–30）。
- 生产 D1 读写、存储与 Worker CPU 是否符合免费额度。
- 生产 Cloudflare Access 策略与 CORS 实际域名是否生效。
- 生产 D1 远程备份恢复演练。
- 纯模拟账户 `ledger_entry` / `sim_order` / `position` 的线上对账一致性。

## 4. 其他文档级发现（已同步修正）

- 根 `README.md` 停留在 v0.1.0 Foundation、15 项测试、4 个端点的旧描述，已更新以反映 v0.9.0 现状并指向 `docs/ACCEPTANCE_SUMMARY.md`。

## 5. 建议顺序

1. 先修 P1-2（Cron 接入熔断/安全暂停）与 P1-3（`/health` 纳入采集健康度），再部署 Beta；否则 Beta 期间外部故障会重复产生 500 且健康探针漏报。
2. 顺带修 P2-1（`duration_ms` 异常路径计时）与 P2-2（熔断后减少无谓重试）。
3. 替换生产占位配置 → 远程迁移 → 部署 → 开始 7–30 天 Beta 观察。
