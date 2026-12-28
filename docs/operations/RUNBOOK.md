# MemeLab 运行手册（v0.9.0）

- 适用范围：本地/preview/production 的 Worker + D1；所有管理 API 在生产受 Cloudflare Access 保护。
- 安全边界：系统仅模拟交易；禁止在运行时填入私钥、API Secret 或真实交易网关地址。
- 值班原则：故障安全失败优先——状态不明时按已暂停处理，先止损再定位。

## 1. 日常巡检（建议每日一次）

1. 健康探针（公开，最小信息）：
   ```bash
   curl -sS https://<worker-host>/health | jq .
   ```
   关注 `data.status`（`ok`/`degraded`）、`data.checkedAt`、`data.leaseOrPause.safetyPaused`、`data.circuit`。
2. 加固状态（管理 API，生产需 Access 身份头）：
   ```bash
   curl -sS -H "Cf-Access-Authenticated-User-Email: <your-email>" \
     https://<worker-host>/api/v1/hardening/status | jq .
   ```
   关注 `safetyPause.active`、`circuits[].state`、`rateLimits[].allowed`、`activeLeases`、`recentIncidents`。
3. 最近事件：
   ```bash
   curl -sS -H "Cf-Access-Authenticated-User-Email: <your-email>" \
     https://<worker-host>/api/v1/incidents | jq '.[0:10]'
   ```
4. 任务执行：
   ```sql
   SELECT job_name, status, error_code, started_at
   FROM job_runs ORDER BY started_at DESC LIMIT 20;
   ```
5. 资源用量：
   ```sql
   SELECT scope, task_key, MAX(duration_ms) AS peak_ms, SUM(external_calls) AS calls
   FROM resource_usage_sample WHERE recorded_at > ? GROUP BY scope, task_key;
   ```
6. `wrangler tail minerlab` 观察结构化日志（只含类型与摘要；出现完整请求体或堆栈视为缺陷）。

## 2. Cron 失败

- 现象：`job_runs` 出现连续 `failed`，或 dashboard 数据停止更新。
- 步骤：
  1. 查 `error_code` 与 `incident_log` 最近 `FAILURE`；不要依赖原始异常文案排障。
  2. 检查上游可用性（`/api/v1/sources`）与 `provider_call_log` 的状态/耗时。
  3. 若为外部调用失败，先确认 `circuit_breaker_state` 是否 OPEN；不要手工重试放大流量。
  4. 需要重放时，用新的 `idempotency_key` 获取 `task_lease`，复用 `discovery_cursor` 位点续跑；绝不清空游标。
  5. 修复后观察至少一个完整 Cron 周期，确认 `job_runs` 恢复 success。
- 升级：连续 3 个周期失败或出现无法解释的账户差异 → 立即安全暂停并升级项目负责人。

## 3. 熔断打开（CIRCUIT_OPEN）

- 现象：`circuits[].state='OPEN'`，`incident_log` 有 `CIRCUIT_OPEN`，采集任务跳过。
- 含义：上游持续失败，OPEN 期间快速失败；冷却窗口结束后自动切 HALF_OPEN 放一个探针。
- 步骤：
  1. 记录 `breaker_key`、`opened_at`、`next_probe_at`、`last_error_code`。
  2. 不要手动清空 `circuit_breaker_state` 以绕过熔断。
  3. 待探针成功后状态自动 CLOSED，并解除因熔断触发的暂停；确认 `RECOVERY` 事件。
  4. 若 HALF_OPEN 探针再次失败，会重新 OPEN 并重置冷却；继续等待并排查上游。
- 告警阈值：`/health` 连续 5 分钟 `degraded`，或单日 `CIRCUIT_OPEN` ≥ 3 次。

## 4. 安全暂停（PAUSE）

- 现象：`safetyPause.active=true`，采集/信号/交易类任务被 `SafetyPauseError` 跳过；健康探针仍可用。
- 步骤：
  1. 查 `incident_log` 最新 `PAUSE` 的 `reason`：`CIRCUIT_OPEN:<key>` 表示熔断联动；`MANUAL` 表示人工；`STATE_UNAVAILABLE` 表示状态不可读。
  2. `STATE_UNAVAILABLE` 优先排查 D1 绑定与迁移状态，不直接恢复。
  3. 确认上游恢复、根因消除后，才调用管理入口清除暂停；清除会写 `RESUME` 事件。
  4. 恢复后观察至少 15 分钟，确认无新 `FAILURE` 与任务跳过。
- 原则：宁可多暂停一分钟，不在状态未知时放行任务。

## 5. D1 备份与恢复

- 详细步骤与验证标准见 `docs/operations/BACKUP_RESTORE.md`。
- 本地日常快照：在迁移完成后导出 JSON 快照并异地保存；不要在版本发布前才首次演练。
- 远程操作需所有者授权；恢复只做 `INSERT OR IGNORE`，不覆盖现有行。

## 6. 外部调度器（GitHub Actions → Worker 触发端点）

Workers Free 账户不允许 Cron 触发器（ADR-0009），生产任务由 GitHub Actions 定时调用 `POST /api/internal/trigger`。

- **前置配置**：Worker Secret `TRIGGER_SECRET`（≥16 字符）；GitHub 仓库 `Secrets.MEMELAB_TRIGGER_SECRET` 同值、`Variables.MEMELAB_WORKER_URL` 为 Worker 根 URL。
- **频率**：market 每 5 分钟、discovery 10 分钟、health 15 分钟、signal 20 分钟、risk 30 分钟、maintenance 每小时第 7 分钟。
- **手动触发**：GitHub Actions 页 `Run workflow` 选择 task；或用签名 curl（见下）。
- **签名口径**：`X-MemeLab-Timestamp`（Unix 秒）、`X-MemeLab-Nonce`（UUID）、`X-MemeLab-Signature` = hex HMAC-SHA256(`${timestamp}.POST./api/internal/trigger.${body}`)。
- **响应**：202 `accepted=true` 表示已受理；202 `accepted=false,reason=HELD` 表示同类任务仍在运行；409 `DUPLICATE` 表示 nonce 重放；401 签名/时间戳错误；400 任务名非法。
- **出口采集与回推（ADR-0010）**：`market` 任务先在 Actions 出口运行 `pnpm --filter @memelab/worker egress:collect`，复用 Provider 解析采集被 Cloudflare 边缘封锁的源并签名回推 `POST /api/internal/ingest`；`kind="ticker"` 写行情与 healthy，`kind="failure"` 如实标 down + 稳定错误码。手动运行 Actions 的 `egress-probe` 可只打印各源状态码、不写库。
- **策略回退**：`apps/worker/src/providers/availability.ts` 的 `EGRESS_COLLECTION_ENABLED=false` 可切回策略 A（Worker 仅采 DEX Screener，其余如实标 down）。
- **排障**：先看 Actions 运行日志（只含任务名、源与 HTTP 状态码），再查 `/api/v1/system/status`、`/api/v1/sources` 与 `/api/v1/incidents`；绝不打印签名或密钥。
- **回滚**：若升级 Workers Paid，恢复 `wrangler.jsonc` 的 `triggers.crons` 并停用 scheduler 工作流；`scheduled` handler 保留无需改动。

### 6.1 自有 GitHub 仓库接入（新建公开项目 `MinerLab`）

GitHub 连接器为只读集成（`POST /user/repos` 返回 `403 Resource not accessible by integration`），不能代建仓库或写工作流。已由所有者在 GitHub 新建公开仓库 `https://github.com/StephenRay-2025/MinerLab`，并完成本地代码与 v0.2.0–v0.9.0 Tags 推送（合并了远端初始 LICENSE 提交，未改写历史与标签）；`egress-probe` 实测 run `51893680131` 成功。若需接入其他自有仓库，按下列步骤操作：

```bash
# 将 <OWNER>/MinerLab 替换为实际自有仓库地址
git -C <本地 MemeLab 目录> remote add origin https://github.com/<OWNER>/MinerLab.git
git -C <本地 MemeLab 目录> push -u origin main --tags
```

仓库侧配置（Settings → Secrets and variables → Actions）：

- Secrets：`MEMELAB_TRIGGER_SECRET` = Worker Secret `TRIGGER_SECRET` 同值（≥16 字符，勿写入代码库或日志）。
- Variables：`MEMELAB_WORKER_URL` = 生产 Worker 根 URL（当前为 `https://minerlab.tishaheen988.workers.dev`）。
- 公开仓库可直接享受 Actions 免费额度；若改用私有仓库，注意每 5 分钟一次的调度会消耗月度免费分钟数。

接入后到 Actions → `Scheduler` → `Run workflow` → `task=egress-probe` 运行出口探测，把结果填回 `docs/phases/v0.9.0/EGRESS_PROBE.md` 与 `BETA_PREFLIGHT.md` 第 9 节。

若使用 Cloudflare Workers Builds 自动部署该仓库：

1. 先把 `apps/worker/wrangler.jsonc` 两处 `database_id` 占位替换为真实 D1 UUID，并执行 `pnpm --filter @memelab/worker migrate:remote`。
2. 在 Workers Builds 将 **Deploy command** 设为 `pnpm run deploy`（脚本内置 `--env production`），**Build command 留空**，不要使用不带 `--env` 的裸 `wrangler deploy`：否则会部署顶层 local vars（`ACCESS_ENABLED=false`、`DEV_AUTH_BYPASS=true`），造成生产无鉴权暴露。注意必须用 `pnpm run deploy` 而非 `pnpm deploy`，后者是 pnpm 内置命令，会报 `ERR_PNPM_NOTHING_TO_DEPLOY`。
3. Worker 名与生产环境名均已与仓库名对齐为 `minerlab`；原生 Cron 已按 ADR-0009 移除，避免 Workers Free 账户触发 `[code: 10072]` 限额。
4. Dashboard 与 API 同域托管：生产 `assets.directory` 指向 `../dashboard/dist`，访问路径为 `https://minerlab.tishaheen988.workers.dev/dashboard/`，`ALLOWED_ORIGIN` 已设为该同源 URL；`pnpm run deploy` 会先构建 Dashboard 再部署 Worker。

### 6.2 Cloudflare Access 启用（生产管理 API 前置）

**当前状态（2026-12-28 12:36 GMT+8）：已配置并生效。** 应用 `68981f47-d30d-48ac-8a11-36d9fd0ed0f0`（domain `minerlab.tishaheen988.workers.dev`）、策略 `Allow Owner`（Include Email `tishaheen988@gmail.com`）、4 条公开路径覆盖；未登录 `/api/v1/system/info`、`/dashboard/`、`/`、`/openapi.json` 返回 302 + `CF_AppSession` + `Www-Authenticate: Cloudflare-Access`，`/health` 200，Actions `task=health` 202。未在 Account API 配置前的 fail-closed 行为由 Worker 侧 `middleware/auth.ts` 承担（无 `Cf-Access-Authenticated-User-Email` 断言头即 401/403）。

配置步骤（供复盘或重建）：

1. Cloudflare Dashboard → **Zero Trust → Access controls → Enable Access**（账户级一次性开启，免费方案最多 50 用户）。
2. 因生产域名为 `workers.dev` 子域（不在账户 DNS zone 内），优先在 **Workers & Pages → `minerlab` → Access** 启用 **Protect this Worker behind Access**，Scope 选 **All traffic**；或在 **Zero Trust → Access controls → Applications → Create new application → Self-hosted and private** 中将 `minerlab.tishaheen988.workers.dev` 以自定义输入方式添加为 public hostname。
3. 配置 Access Policy：**Allow**，Include 选 **Emails** 并填所有者邮箱（或邮箱域）；默认拒绝其余访问。Cloudflare Access 在边缘剥离客户端伪造的 `Cf-Access-Authenticated-User-Email` 并注入真实身份，Worker 侧 `middleware/auth.ts` 只需校验该断言头存在。
4. **必须配置公开路径覆盖（Public path overrides）**：在对应 Access 应用的 **Destinations → Public path overrides → Manage public paths** 添加 `/health`、`/api/internal/trigger`、`/api/internal/trigger/state`、`/api/internal/ingest`（精确路径，不带隐式通配符），Apply 后保存应用。否则 GitHub Actions 的 HMAC 签名回推与内部触发会被 Access 登录页拦截，定时调度再度失败。
5. 验证：未登录 `/api/v1/system/info` 与 `/dashboard/` 被 Access 拦截（302 + `CF_AppSession`）；经 Access 登录后 `/dashboard/` 加载且同源 `/api/v1/overview` 返回 200；`/health` 无登录提示返回 200，Actions `task=health` 仍返回 202。
6. **坑位记录**：Dashboard 的 Path 字段若残留字面 `/A`，会被保存为 `minerlab.tishaheen988.workers.dev/A`，Access 仅保护 `/A` 路径而生产接口仍直达 Worker；须确保 `domain`、`self_hosted_domains`、`destinations[0].uri` 均为精确主机名 `minerlab.tishaheen988.workers.dev`。可用 `PUT /accounts/{account_id}/access/apps/{app_id}` 修正（需 `Access: Apps and Policies Write` 权限）。

烟测实测结论见 `docs/phases/v0.9.0/PRODUCTION_SMOKE_REPORT.md`。

### 6.3 生产签名密钥配置（所有者执行）

Worker Secret `TRIGGER_SECRET` 与 GitHub Secret `MEMELAB_TRIGGER_SECRET` 必须**同值且 ≥16 字符**；`MEMELAB_WORKER_URL` 变量已设为 `https://minerlab.tishaheen988.workers.dev`。

- Cloudflare：Dashboard → Workers & Pages → `minerlab` → Settings → Variables and Secrets → Add Secret，或
  ```bash
  printf '%s' '<共享密钥>' | pnpm --filter @memelab/worker exec wrangler secret put TRIGGER_SECRET --env production
  ```
- GitHub：`StephenRay-2025/MinerLab` → Settings → Secrets and variables → Actions → New repository secret → `MEMELAB_TRIGGER_SECRET`。
- 禁止把密钥写入代码库、`.dev.vars`、日志或提交信息；轮换时两侧必须同步更新。
- **缺失表现（2026-12-28 实测）**：若 GitHub `MEMELAB_TRIGGER_SECRET` 未设置而 `MEMELAB_WORKER_URL` 已设置，每个 cron 都会在 `Call signed Worker trigger endpoint` 步骤报 `##[error]MEMELAB_WORKER_URL / MEMELAB_TRIGGER_SECRET not configured` 并 exit 1；因 6 条 cron 每 5 分钟至少触发一次，失败记录会持续累积。此时 Worker 本身与 `/health` 正常，D1 无新增任务数据。
- **止血**：通过 GitHub API `PUT /repos/StephenRay-2025/MinerLab/actions/workflows/468746976/disable` 可将工作流置为 `disabled_manually`，阻止失败刷屏；注意 `/enable` 端点即使传 `{"enabled":false}` 也不会停用，必须使用 `/disable`。
- **恢复**：两侧写入同值密钥后，通过 `PUT /repos/StephenRay-2025/MinerLab/actions/workflows/468746976/enable` 恢复调度（或在 Actions 页启用工作流），再按 §6.4 执行 `task=market` 烟测。

### 6.4 生产烟测清单（密钥与 Access 就绪后执行）

1. **基线**：`GET /health` → 200，`dataChain.healthySources=0`；D1 `SELECT count(*) FROM market_ticker`、`job_runs`、`provider_call_log` 均为 0（迁移 8 条、`source_status` 5 条）。
2. **未签名拒绝**：`POST /api/internal/trigger` 无签名 → `401 UNAUTHORIZED`；`GET /api/v1/system/info` 未登录 → `401 UNAUTHORIZED`。
3. **触发调度**：GitHub Actions → `Scheduler` → `Run workflow` → `task=market`，预期 `egress collector done: ok=2 failed=3`、`ingest ... status=200`、`trigger task=market status=202`。
4. **数据核验**：D1 `market_ticker`、`source_status`、`provider_call_log`、`job_runs`、`task_lease` 行数增长；`/health` 的 `dataChain.healthySources` ≥ 2、`recentJobRuns` > 0。
5. **前端核验**：经 Access 登录 `https://minerlab.tishaheen988.workers.dev/dashboard/`，页面加载且同源 `/api/v1/overview`、`/api/v1/markets/tickers` 返回 200；`/` 与 `/openapi.json` 需 Access 身份断言。
6. **安全核验**：`git status` 干净、仓库无密钥或签名字段；`/dashboard/` 静态资源路径为 `/dashboard/assets/*`，`/` 与 `/api/*` 仍由 Worker 路由（未被静态资产覆盖）。

## 7. 告警与升级

| 级别 | 触发                                             | 动作                         |
| ---- | ------------------------------------------------ | ---------------------------- |
| P3   | 单次 Cron 失败或单次限流拒绝                     | 记录事件，下一周期观察       |
| P2   | 连续 3 次失败 / 熔断打开 / 手动暂停              | 值班排查，更新事件摘要       |
| P1   | 安全暂停超过 30 分钟 / 资源超免费额度 / 账户差异 | 立即升级项目负责人，暂停发布 |
| P0   | 数据泄露、私钥或密钥入库、疑似真实交易路径       | 停用相关端点并上报所有者     |

- 升级信息只包含：时间、环境、事件 ID、稳定错误码、影响范围；不传送密钥、请求体或完整堆栈。
- Beta 期间每日对照 `docs/phases/v0.9.0/BETA_OBSERVATION.md` 填写观察值，不得补造历史数据。
