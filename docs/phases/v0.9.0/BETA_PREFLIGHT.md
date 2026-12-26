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

| 编号 | 等级 | 类别      | 现象与证据                                                                                               | 根因                                                                                              | 修复方案                                                                                                                                                                            | 状态                            |
| ---- | ---- | --------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| P1-1 | P1   | 上游封锁  | 本地 5 源全超时；边缘直连 Binance/Bitget/Solana RPC 403、GeckoTerminal 429、仅 DEX Screener 串行 200     | 上游 API 封锁 Cloudflare 出口 IP 或免费额度不足（本地经代理直连 3 源均 200，证明 URL 与解析正确） | 需所有者决策数据源策略（付费 API / 减少数据源 / 接受空态），在零新增成本红线内无法全部修复                                                                                          | 已验证（2026-12-23，见第 6 节） |
| P1-2 | P1   | 代码缺口  | `*/2` 返回 `500 exception`；`circuit_breaker_state`、`incident_log` 为空，`/health` 仍 `ok`              | v0.9.0 熔断/安全暂停服务已实现，但未接入 v0.2–v0.8 各 Cron；全源失败无事件与暂停联动              | `market-cron` 接入 `HardeningService`：入口 `assertTaskAllowed("COLLECTION")`、按源 `checkCircuit`、全源失败触发全局熔断与安全暂停并记录 `CIRCUIT_OPEN` 事件；Cron 受控结束不抛 500 | 已修复（2026-12-22）            |
| P1-3 | P1   | 可观测性  | 市场采集 `ALL_SOURCES_FAILED` 且 5 源全 `down` 后 `/health` 仍返回 `status:"ok"`                         | `/health` 仅汇总 Access/Circuit/D1，未检查近期 `job_runs` 失败率与 `source_status`                | 扩展 `getHealthReport` 与 `healthReportSchema`：统计最近 N 次任务失败与可用数据源数，连续失败或数据源全断时降级 `degraded`，只暴露计数                                              | 已修复（2026-12-22）            |
| P2-1 | P2   | 可观测性  | 6 条失败调用 `duration_ms` 全为 `0`，但 Cron 整体耗时 150 秒                                             | `market-cron` 给 `collectTickers` 传入固定 `now: () => now`，导致 `finishedAt - startedAt` 恒为 0 | `collectTickers` 用独立墙钟 `Date.now()` 计量耗时，保留 `now()` 的时间语义以维持测试确定性                                                                                          | 已修复（2026-12-22）            |
| P2-2 | P2   | 性能/成本 | 单轮市场采集 150396ms，且每 2 分钟重演                                                                   | 6 个目标串行重试、全断后无熔断抑制                                                                | 随 P1-2 全局熔断 + 安全暂停联动解决：暂停期间跳过采集、冷却后半开探针恢复，避免持续空转                                                                                             | 已修复（2026-12-22）            |
| P1-4 | P1   | 部署阻塞  | 临时部署时 Worker 上传成功，但 6 个 Cron 均未注册：`[code: 10072] Workers Free limit of 0 cron triggers` | Workers Free 计划不允许任何 Cron 触发器，与当前架构及零新增成本红线冲突                           | 已按所有者选择实施方案 B：GitHub Actions cron + HMAC 签名触发端点（ADR-0009）；市场采集频率由 `*/2` 调整为 `*/5`                                                                    | 已修复（2026-12-23，见第 8 节） |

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

**结论**：4 项代码缺口已修复并通过真实本地复检；P1-1 已通过 Cloudflare 边缘冒烟定位为上游封锁（见第 6 节）。

## 6. Cloudflare 边缘冒烟（P1-1 验证，2026-12-23）

### 部署方式

- wrangler 未认证，使用 `--temporary` 临时账户（Cuddly Roquefort，60 分钟 claim）完成部署，**未使用生产凭据、未修改仓库中的生产占位配置**。
- 临时 D1 `memelab-db`（ID `94c45f1f-fbc6-40df-ba6c-3073b850f72c`），远程迁移 0001–0008 全部成功；Worker `https://memelab-worker.cuddly-roquefort.workers.dev` 的 `/health`、`/api/v1/sources`、`/api/v1/system/status` 均 200，D1 连接正常。
- 临时诊断 Worker 与临时配置在冒烟后已删除，工作区干净。

### 联网结果（边缘直连，串行）

| Provider            | 边缘结果 | 响应片段                                                       | 本地经代理直连  | 判定                          |
| ------------------- | -------- | -------------------------------------------------------------- | --------------- | ----------------------------- |
| Binance             | **403**  | HTML 403 Forbidden                                             | 200（真实行情） | 上游封锁 Cloudflare 出口 IP   |
| Bitget              | **403**  | `{"cloudflare":"block"}`                                       | 200（真实行情） | 上游 Cloudflare WAF 阻断云 IP |
| DEX Screener        | **200**  | 真实 pair 数据                                                 | 200             | 串行可用；并行会 429          |
| GeckoTerminal       | **429**  | `You've exceeded the Rate Limit... subscribe to our API plans` | —               | 免费额度不足，需付费计划      |
| Solana RPC (public) | **403**  | `Your IP or provider is blocked from this endpoint`            | —               | 公共 RPC 明确封锁云厂商 IP    |

替代端点同样失败：`data-api.binance.vision` 403、自定义 User-Agent 无效、`solana-rpc.publicnode.com` 返回 403（要求 personal token）。

**P1-1 结论**：不是代码缺陷、不是本地网络问题，而是**上游 API 对 Cloudflare 出口 IP 的封锁/限流**。5 个 Provider 仅 DEX Screener 在串行低频下可用，其余 4 个在边缘不可达。在零新增付费成本红线内，无法同时满足全部数据源的云端采集。

### 新发现 P1-4：Workers Free 账户 Cron 触发器限额为 0

- 证据：临时部署时 Worker 上传成功，但 `Deployed memelab-worker triggers` 报 `[code: 10072] This account has reached the Workers Free limit of 0 cron triggers per account. Upgrade to Workers Paid...`，6 个 Cron 均未注册。
- 影响：当前架构的 `*/2` 市场采集、`*/10` 发现、`*/15` 巡检、`*/20` 信号、`*/30` 风险、`7 * * * *` 维护在免费计划上**全部无法运行**；与冻结的「零新增付费成本」红线直接冲突。
- 需所有者决策（不在本次自动实施）：A) 升级 Workers Paid（约 $5/月，须另开 ADR 并放宽成本红线）；B) 保留免费计划，改为外部免费调度器（如 GitHub Actions cron）调用 Worker HTTP 触发端点（须开发触发端点并评估安全）；C) 接受无自动采集，Dashboard 如实显示空态。

## 7. 后续顺序

1. ~~先由所有者决策 P1-4（Cron 运行方式）~~ 已决策并实施（方案 B，见第 8 节）；P1-1 数据源策略仍待所有者决策。
2. 替换生产占位配置 → 远程迁移 → 生产部署 → 在 GitHub 仓库配置 Secrets/Variables → 开始 7–30 天 Beta 观察。
3. Beta 观察期间如出现外部故障，已有熔断/安全暂停与健康降级链路可自动保护。

## 8. P1-4 修复：外部调度器（2026-12-23，ADR-0009）

所有者选择方案 B：保留 Workers Free，改用 GitHub Actions cron 调用 Worker 的 HMAC 签名触发端点。

- **新增端点**：`POST /api/internal/trigger`（不纳入 OpenAPI 文档、不受 Cloudflare Access 保护），`GET /api/internal/trigger/state`（运维查询）。签名内容 `${timestamp}.${method}.${path}.${rawBody}`，HMAC-SHA256 + 300 秒时间窗 + nonce 幂等（复用 `task_lease`），密钥通过 Wrangler Secret `TRIGGER_SECRET` 注入。
- **任务白名单**：`market`/`discovery`/`risk`/`signal`/`health`/`maintenance`，映射现有 6 个任务函数并复用安全暂停守卫；返回 202 + `ctx.waitUntil` 后台执行，真实结果写 `job_runs`。
- **调度工作流**：`.github/workflows/scheduler.yml`，6 条 `schedule` 规则 + `workflow_dispatch` 手动触发；密钥走 `Secrets.MEMELAB_TRIGGER_SECRET`，URL 走 `Variables.MEMELAB_WORKER_URL`；日志只输出任务名与状态码。因 GitHub Actions 最小可靠间隔 5 分钟，市场采集由 `*/2` 调整为 `*/5`。
- **安全评估**：共享密钥不入代码/不入库、HMAC 定长比较防时序侧信道、时间戳防重放、nonce 幂等防重复执行、任务白名单防滥用、未知错误统一信封不泄露签名细节；原生 `scheduled` handler 保留作为回滚路径。
- **验证**：新增 11 项测试（签名纯函数 5 + 端点集成 6），全仓 148 worker + 5 dashboard 用例通过；本地真实冒烟：合法签名 202 ACCEPTED、错误密钥 401、未知任务 400、串行重放 409 DUPLICATE。
- **配置状态（2026-12-26）**：GitHub `Variables.MEMELAB_WORKER_URL` 已设为 `https://minerlab.tishaheen988.workers.dev`；Worker Secret `TRIGGER_SECRET` 已创建，但需由所有者在两侧写入同一个已知密钥（Worker `TRIGGER_SECRET` 与 GitHub `Secrets.MEMELAB_TRIGGER_SECRET`，≥16 字符），详见 `docs/operations/RUNBOOK.md` §6.3。

## 9. P1-1 策略 A / C 前提实测（2026-12-23）

### 策略 A 前提：已验证成立

临时边缘 Worker 在 Cloudflare 边缘串行调用 DEX Screener 5 次（间隔 300ms）+ GeckoTerminal 1 次：

| 探测             | 状态             | 耗时   | 响应                          |
| ---------------- | ---------------- | ------ | ----------------------------- |
| DEX Screener ×5  | **5/5 全部 200** | 4–7 ms | 每次 41038 字节真实 pair 数据 |
| GeckoTerminal ×1 | 429              | 4 ms   | 仍要求订阅付费计划            |

结论：DEX Screener 在边缘串行低频下稳定可用，策略 A（收敛到可用源 + 其余如实 `down`）可作为即时兜底；GeckoTerminal 在零成本红线内不可用。

### 策略 A 已落地到代码（2026-12-24）

- `src/providers/availability.ts`：集中声明 5 个源的边缘可用性、稳定错误码与实测证据；`ACTIVE_COLLECTION_TARGETS` 仅含 `dex_screener/SOL`，`blockedSources()` 返回其余 4 个源。策略 C 实测通过后只需改此表，无需动业务逻辑。
- `repositories/market-data.ts` `markBlockedSources()`：把 4 个不可用源如实写为 `down` + `UPSTREAM_IP_BLOCKED`（3 个）或 `UPSTREAM_RATE_LIMIT`（1 个），不更新 `last_success_at`，不伪造连接状态。
- `scheduler/market-cron.ts`：`DEFAULT_TARGETS` 收敛为单一 DEX Screener 目标；每轮采集前同步不可用源状态；配合 5 分钟 GitHub Actions 调度与已有熔断/安全暂停链路。
- 验证：新增 3 项测试（单测 2 + 真实 D1 集成 1），集成测试断言 `fetchMock` 仅调用 1 次、4 源 `down` 且错误码正确、`job_runs` `targets=1`；全仓 151 worker + 5 dashboard 用例通过。本地签名触发冒烟确认 `provider_call_log` 仅 1 条、`targets=1`，4 个封锁源如实标 `down`（本地代理波动导致 DEX Screener 本轮 `REQUEST_TIMEOUT`，边缘 5/5 200 的证据不受影响）。

### 策略 C：已落地（2026-12-24，ADR-0010）

GitHub Actions 出口 IP 未能在本环境自动实测（本地无 `gh` CLI / `GITHUB_TOKEN`，GitHub MCP 集成只读：创建仓库与分支均返回 `403 Resource not accessible by integration`）。因此策略 C 按「不依赖预先探测结果」设计并落地：

- **摄入端点** `POST /api/internal/ingest`：复用 ADR-0009 的 HMAC 签名、时间窗与 nonce 幂等；`kind="ticker"` 写统一行情并标 healthy，`kind="failure"` 不写行情、如实标 down + 稳定错误码。
- **出口采集脚本** `apps/worker/scripts/egress-collector.ts`：复用 Provider 解析与 `EGRESS_COLLECTION_TARGETS`，串行采集并签名回推；`--probe` 模式只输出状态码。
- **调度集成**：`.github/workflows/scheduler.yml` 的 `market` 任务先跑 `egress:collect` 再触发 Worker；新增 `egress-probe` 手动触发项，供所有者在 Actions 页随时获取出口可达性矩阵（见 `EGRESS_PROBE.md`）。
- **策略开关**：`EGRESS_COLLECTION_ENABLED = true` 时 Worker 不覆盖被封源状态，避免与回推抖动；改 `false` 即回退策略 A。
- **验证**：新增 5 项测试（摄入端点集成 4 + 可用性单测扩展 1），全仓 156 worker + 5 dashboard 用例通过；真实 Worker 冒烟：签名回推 ticker 后 binance 变 healthy 且行情落库，回推 failure 后 solana_rpc 标 down + `UPSTREAM_IP_BLOCKED`。

### 策略 C 出口探测实测（2026-12-26，GitHub Actions）

在公开仓库 `StephenRay-2025/MinerLab` 触发 `Scheduler` → `egress-probe`（run `51893680131`，success），`ok=2 failed=3`：

| 出口    | Binance BTC/USDT               | Binance ETH/USDT               | Bitget BTC/USDT | GeckoTerminal SOL               | Solana RPC WSOL |
| ------- | ------------------------------ | ------------------------------ | --------------- | ------------------------------- | --------------- |
| 边缘    | 403                            | 403                            | 403             | 429                             | 403             |
| Actions | `EXCHANGE_NOT_AVAILABLE` 716ms | `EXCHANGE_NOT_AVAILABLE` 662ms | **200** 369ms   | `EXCHANGE_NOT_AVAILABLE` 1776ms | **200** 128ms   |

- **结论**：策略 C **部分成立**；Bitget 与 Solana RPC 通过 Actions 出口恢复，Binance 与 GeckoTerminal 在 Actions 出口仍不可用，运行时 `kind="failure"` 会如实标 `down`，不伪造健康状态。
- **待所有者操作**：按 `RUNBOOK.md` §6.3 在 Worker 与 MinerLab 仓库写入同值共享密钥，并在 Cloudflare Dashboard 启用 Access（账户尚未开启，见 §6.2）；就绪后按 §6.4 执行生产烟测。是否收敛 3 个失败目标或转策略 D（付费 API，需另开 ADR）待所有者决策。
