# Beta 待办 #74–#78 可执行命令（2026-12-28）

配套文档：`docs/phases/v0.9.0/BETA_OBSERVATION.md`、`docs/operations/BACKUP_RESTORE.md`、`docs/operations/RUNBOOK.md`。所有命令在 Git Bash（`D:/Files/Buddy-Tencent/MemeLab`）下可直接复制执行；令牌只出现在环境变量中，不写入代码库或日志。

## 执行状态（2026-12-28 17:09 GMT+8）

已由 agent 直接执行并取证，无需重复运行：

- **#74**：Access 拦截 302（`/api/v1/system/info`、`/dashboard/`、`/`、`/openapi.json`）、`/health` 200、未签名 `/api/internal/trigger` 401；D1 基线 `job_runs=2`、`market_ticker=3`、`provider_call_log=6`、`circuit_breaker_state=2`、`incident_log=0`、`resource_usage_sample=0`、`ledger_entry=0`、`sim_order=0`、`position=0`；`job_runs` 2 条均 `success`（`market-ticker-collection`、`system-health-probe`）；`/health` `healthySources=3`、`downSources=2`、`recentJobRuns=2`。基线 SQL 已修正为标量子查询（9 段 `UNION ALL` 会触发 SQLite `too many terms in compound SELECT`）。
- **#77（已闭环，K05 已关闭）**：远程 D1 导出成功，快照 SHA-256 `685279b3fcd4ec8134a97ba747f05ad09d1f7f21e64dde248f54c2323c267f00`；本地真实 D1 备份恢复集成测试 `hardening-service.test.ts` 6 用例全绿；导出 SQL 在独立本地 D1（`/tmp/drill-d1`）恢复后逐表行数与生产基线一致（8/2/3/6/2/0/0），唯一 `DELETE` 仅作用于隔离实例 `sqlite_sequence`，生产库未改动。
- **#78**：K03 定位在 `apps/worker/src/services/trading-service.ts:176`（SELL 锁仓位由撮合时处理）与 `:221–234`（撮合时用 `prevAmount` 计算）；交易单测与集成测试 18 用例全绿；`source_status` 3 healthy / 2 down，`provider_call_log` 失败 3 条均为 `EXCHANGE_NOT_AVAILABLE`（binance 2、geckoterminal 1）；已触发 `egress-probe` 复测（run `52263134902` success，`ok=2 failed=3`：Bitget 200 279ms、Solana RPC 200 94ms，Binance 2 项与 GeckoTerminal 仍 `EXCHANGE_NOT_AVAILABLE`）。

**仅剩用户浏览器侧物理不可自取项**：用 `tishaheen988@gmail.com` 完成 Access 邮箱一次性验证码登录，确认 `/dashboard/` 页面加载且同源 `/api/v1/overview` 返回 200；该邮箱 OTP 凭据不在 agent 可访问范围内。

## 0. 公共环境变量与远程 D1 查询函数

```bash
export PROJECT='D:/Files/Buddy-Tencent/MemeLab'
export CF_TOKEN='<Cloudflare 用户令牌：含 D1: Edit + Access: Apps and Policies Write>'
export CF_ACC='0a01ea744880169edf9649caced08081'
export DB_UUID='bd532733-fc03-4553-a406-fd3736bddb05'
export WORKER_URL='https://minerlab.tishaheen988.workers.dev'
export REPO='StephenRay-2025/MinerLab'
export WORKFLOW_ID='468746976'
cd "$PROJECT"
export GH_TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill | sed -n 's/^password=//p')

# 远程 D1 查询函数：d1q "<SQL>"
d1q() {
  curl -sS --max-time 30 -X POST \
    -H "Authorization: Bearer $CF_TOKEN" -H 'Content-Type: application/json' \
    -d "{\"sql\":\"$1\"}" \
    "https://api.cloudflare.com/client/v4/accounts/$CF_ACC/d1/database/$DB_UUID/query" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s);const r=(d.result||[])[0];console.log(r?JSON.stringify(r.results,null,2):JSON.stringify(d.errors));});'
}
```

## #74 Day 1 启动与基线确认（2026-12-28）

```bash
# 1) Access 边缘拦截核验（预期 302 + CF_AppSession + Www-Authenticate）
for p in /api/v1/system/info /dashboard/ / /openapi.json; do
  printf "%-24s " "$p"
  curl -sS -o /dev/null -w "HTTP %{http_code}\n" --max-time 30 "$WORKER_URL$p"
done

# 2) 公开路径与签名端点核验（预期 /health 200、未签名 internal 401 JSON）
printf "%-24s " "/health"; curl -sS -o /dev/null -w "HTTP %{http_code}\n" "$WORKER_URL/health"
printf "%-24s " "unsigned-internal"; curl -sS -o /dev/null -w "HTTP %{http_code}\n" \
  -X POST -H 'Content-Type: application/json' -d '{"task":"health"}' "$WORKER_URL/api/internal/trigger"

# 3) 浏览器登录态核验：打开下列地址，用 tishaheen988@gmail.com 完成 Access 登录
#    确认页面加载，且页面内同源 /api/v1/overview 返回 200（带 Access 会话 Cookie）
echo "Open in browser: $WORKER_URL/dashboard/"

# 4) Day 1 基线采集（把输出填入 BETA_OBSERVATION.md Day 1 行）
#    注意：SQLite 对 compound SELECT 项数有限制，9 张表须用标量子查询，勿用 9 段 UNION ALL
d1q "SELECT (SELECT count(*) FROM job_runs) AS job_runs, (SELECT count(*) FROM market_ticker) AS market_ticker, (SELECT count(*) FROM provider_call_log) AS provider_call_log, (SELECT count(*) FROM circuit_breaker_state) AS circuit_breaker_state, (SELECT count(*) FROM incident_log) AS incident_log, (SELECT count(*) FROM resource_usage_sample) AS resource_usage_sample, (SELECT count(*) FROM ledger_entry) AS ledger_entry, (SELECT count(*) FROM sim_order) AS sim_order, (SELECT count(*) FROM position) AS position;"
curl -sS "$WORKER_URL/health"
```

## #75 Day 2–7 连续观察（最小判定窗口）

```bash
# 每日执行：设定当日零点毫秒时间戳（Git Bash date）
DAY_START_MS=$(( $(date -d 'today 00:00:00' +%s) * 1000 ))
echo "DAY_START_MS=$DAY_START_MS"

# 1) 任务成功率与错误码（对应观察表「Cron 成功率」）
d1q "SELECT job_name, status, error_code, COUNT(*) AS n FROM job_runs WHERE started_at >= $DAY_START_MS GROUP BY job_name, status, error_code ORDER BY job_name, status;"

# 2) 熔断打开（对应「熔断打开」）
d1q "SELECT * FROM circuit_breaker_state;"

# 3) 安全暂停 / 恢复 / 限流拒绝（对应「安全暂停」「限流拒绝」）
d1q "SELECT kind, severity, COUNT(*) AS n FROM incident_log WHERE created_at >= $DAY_START_MS GROUP BY kind, severity;"

# 4) 资源采样峰值与 D1 读写行数、外部调用（对应「采样峰值」「D1 读/写行数」「外部调用」）
d1q "SELECT MAX(duration_ms) AS max_duration_ms, SUM(external_calls) AS external_calls, COUNT(*) AS samples FROM resource_usage_sample WHERE recorded_at >= $DAY_START_MS;"

# 5) 纯模拟账户对账（对应「账户差异」）
d1q "SELECT (SELECT COUNT(*) FROM ledger_entry) AS ledger_entries, (SELECT COUNT(*) FROM sim_order) AS sim_orders, (SELECT COUNT(*) FROM position) AS positions;"

# 6) GitHub Actions 调度成功率交叉核验
curl -sS -H "Authorization: Bearer $GH_TOKEN" -H 'Accept: application/vnd.github+json' \
  "https://api.github.com/repos/$REPO/actions/runs?per_page=30" \
| node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s);console.log(JSON.stringify((d.workflow_runs||[]).map(r=>({id:r.id,event:r.event,conclusion:r.conclusion,created:r.created_at})),null,2));});'

# 7) 健康探针（对应「健康探针」；不得含密钥或堆栈）
curl -sS "$WORKER_URL/health"

# 8) 满 7 天后：把 Day 1–7 真实观测值填入 BETA_OBSERVATION.md 观察表，并给出最小窗口阶段结论
```

### #75 Day 4–7 最小窗口一键采集（2026-12-31 启动，替代上方手工拼命令）

```bash
# 日期映射：Day 4=2027-01-01、Day 5=2027-01-02、Day 6=2027-01-03、Day 7=2027-01-04
# 2027-01-05 09:00 仅做 Day 7 收盘复核与最小窗口结论，不新增 Day 8 行
# 双通道：Worker 域名走默认代理；Cloudflare / GitHub API 在采集器内用 --noproxy '*' 直连
cd "$PROJECT"
CF_TOKEN="$CF_TOKEN" node scripts/beta-daily-collect.mjs --day 4 --date 2027-01-01

# 输出：当日 Markdown 建议行 + T1–T4 显式判定 + 原始证据 JSON
#       docs/phases/v0.9.0/observations/day-4-2027-01-01.json
# 复核后追加至 BETA_OBSERVATION.md 与 AlphaEngine/METRICS_LEDGER.md；
# 采集失败记「未采集」，严禁填 0 或补造；12-30 无观察行须在 Day 7 结论中披露。
```

## #76 Day 8–30 连续观察与阶段结论

```bash
# 每日重复 #75 的 8 条命令并填入观察表对应日期行

# 30 天汇总：按天统计任务成功率与失败码
d1q "SELECT date(started_at/1000,'unixepoch') AS day, status, COUNT(*) AS n FROM job_runs GROUP BY day, status ORDER BY day, status;"

# 30 天资源峰值与事件汇总
d1q "SELECT MAX(duration_ms) AS max_duration_ms, SUM(external_calls) AS total_external_calls FROM resource_usage_sample;"
d1q "SELECT kind, COUNT(*) AS n FROM incident_log GROUP BY kind;"

# 完成后填写 BETA_OBSERVATION.md「阶段结论」5 项并附原始证据：
#   观察天数 / 故障可恢复或安全暂停 / 资源符合免费额度 / 无无法解释账户差异 / 值班人复核人日期
```

## #77 生产 D1 远程备份恢复演练（K05）

```bash
# 1) 导出远程快照（只留存，不改动生产；date_tag 按实际日期）
DATE_TAG=$(date +%Y%m%d)
CLOUDFLARE_API_TOKEN="$CF_TOKEN" CLOUDFLARE_ACCOUNT_ID="$CF_ACC" \
  pnpm -C apps/worker exec wrangler d1 export DB --remote --output "./backup-remote-$DATE_TAG.sql"
sha256sum "./backup-remote-$DATE_TAG.sql"

# 2) 本地真实 D1 备份恢复集成测试（导出→清空→恢复→行数与内容一致）
pnpm -C apps/worker exec vitest run --config tests/vitest.config.mts \
  tests/integration/hardening-service.test.ts

# 3) 关键表行数基线（远程快照关键表 vs 本地隔离库比对）
d1q "SELECT 'task_lease' AS t, COUNT(*) AS n FROM task_lease UNION ALL SELECT 'circuit_breaker_state', COUNT(*) FROM circuit_breaker_state UNION ALL SELECT 'incident_log', COUNT(*) FROM incident_log UNION ALL SELECT 'resource_usage_sample', COUNT(*) FROM resource_usage_sample;"
CLOUDFLARE_API_TOKEN="$CF_TOKEN" CLOUDFLARE_ACCOUNT_ID="$CF_ACC" \
  pnpm -C apps/worker exec wrangler d1 execute DB --local \
  --command "SELECT 'task_lease' AS t, COUNT(*) AS n FROM task_lease UNION ALL SELECT 'incident_log', COUNT(*) FROM incident_log UNION ALL SELECT 'resource_usage_sample', COUNT(*) FROM resource_usage_sample;"

# 4) 核验标准见 docs/operations/BACKUP_RESTORE.md §3
#    生产库禁止 DROP/DELETE/REPLACE 覆盖；恢复只在隔离环境用 INSERT OR IGNORE
#    完成后在 KNOWN_ISSUES.md 关闭 K05，记录日期/快照哈希/验证结论
```

## #78 评估修复 v0.6.0 K03 与数据源收敛

```bash
# 1) K03 定位：SELL 锁仓位由撮合时处理，核对下单前置是否校验实际持仓充足性
grep -n "SELL 锁仓位\|getPosition\|prevAmount" apps/worker/src/services/trading-service.ts
sed -n '165,245p' apps/worker/src/services/trading-service.ts

# 2) 运行交易相关单测与集成测试（修改后复跑全仓）
pnpm --filter @memelab/worker exec vitest run --config tests/vitest.config.mts \
  tests/unit/trading.test.ts tests/integration/trading-service.test.ts
pnpm format:check && pnpm -r --if-present typecheck && pnpm test

# 3) 数据源状态与失败统计（为收敛决策提供真实数据）
d1q "SELECT source_id, status, last_error_code, updated_at FROM source_status ORDER BY source_id;"
d1q "SELECT source, error_code, COUNT(*) AS n FROM provider_call_log GROUP BY source, error_code ORDER BY source, n DESC;"

# 4) Actions 出口可达性复测（不写库；在 GitHub Actions 的 egress-probe 中运行更准确）
curl -sS -X POST -H "Authorization: Bearer $GH_TOKEN" -H 'Accept: application/vnd.github+json' \
  -H 'Content-Type: application/json' -d '{"ref":"main","inputs":{"task":"egress-probe"}}' \
  "https://api.github.com/repos/$REPO/actions/workflows/$WORKFLOW_ID/dispatches"

# 5) 若决定收敛：编辑 apps/worker/src/providers/availability.ts 的 EGRESS_COLLECTION_TARGETS，
#    复跑 pnpm format:check && pnpm test && pnpm --filter @memelab/worker exec wrangler deploy --dry-run --env production 后提交
```
