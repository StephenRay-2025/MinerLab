# G4 最小窗口 Day 4–7 完整采集命令与证据路径（#75）

- 建立时间：2027-01-01 21:24 GMT+8（Day 4 完整证据落盘后）
- 适用范围：AlphaEngine G4 最小判定窗口 Day 4–7（2027-01-01 ～ 2027-01-04）及 2027-01-05 Day 7 收盘复核
- 配套文件：`BETA_OBSERVATION.md`（观察表与运行计划）、`BETA_TODO_COMMANDS.md`（#74–#78 通用命令）、`scripts/beta-daily-collect.mjs`（采集器）、`docs/operations/PHASE_G0_G4_VERIFICATION.md`（阶段判定）
- 纪律：所有观测值必须来自下列确定性命令的真实输出；采集失败记「未采集」与原因，禁止填 0 或补造；禁止将真实令牌写入代码库或任何提交文件

## 0. 公共环境与双通道

```bash
export PROJECT='D:/Files/Buddy-Tencent/MemeLab'
export LEDGER='D:/Files/Buddy-Tencent/AlphaEngine/METRICS_LEDGER.md'
export CF_ACC='0a01ea744880169edf9649caced08081'
export DB_UUID='bd532733-fc03-4553-a406-fd3736bddb05'
export WORKER_URL='https://minerlab.tishaheen988.workers.dev'
export REPO='StephenRay-2025/MinerLab'
cd "$PROJECT"

# CF_TOKEN 自动从环境变量或本地 .env 读取（.env 已被 .gitignore 忽略，不入库）
# GH_TOKEN 从 git credential 自动读取
export GH_TOKEN=$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill | sed -n 's/^password=//p')

# 通道约束（2026-12-31 实测）：
#   1) 生产 Worker 域名走默认代理 HTTP_PROXY/HTTPS_PROXY；直连 DNS 污染到 157.240.17.35 超时
#   2) Cloudflare API / GitHub API 必须加 --noproxy '*' 直连；默认代理导致 schannel TLS 握手失败

# 远程 D1 查询函数：d1q "<SQL>"（自动走直连通道）
d1q() {
  curl --noproxy '*' -sS --retry 2 --retry-all-errors --max-time 30 -X POST \
    -H "Authorization: Bearer ${CF_TOKEN:-$(sed -n 's/^CF_TOKEN=//p' .env)}" \
    -H 'Content-Type: application/json' \
    -d "{\"sql\":\"$1\"}" \
    "https://api.cloudflare.com/client/v4/accounts/$CF_ACC/d1/database/$DB_UUID/query" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const d=JSON.parse(s);const r=(d.result||[])[0];console.log(r&&d.success?JSON.stringify(r.results,null,2):JSON.stringify(d.errors||d));});'
}
```

## 1. 一键采集命令与原始证据路径

采集器自动完成 9 项 D1 查询、Actions 近 24h `schedule` 精确分页统计、`/health`、Access 302 与 T1–T4 判定，输出 Markdown 建议行、判定 JSON 与原始证据文件。

| Day | 日期       | 完整命令（在 `$PROJECT` 下执行）                                | 原始证据 JSON 路径                                      | 状态                                       |
| --- | ---------- | --------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------ |
| 4   | 2027-01-01 | `node scripts/beta-daily-collect.mjs --day 4 --date 2027-01-01` | `docs/phases/v0.9.0/observations/day-4-2027-01-01.json` | **已生成，`unavailable=[]`**（21:05 补采） |
| 5   | 2027-01-02 | `node scripts/beta-daily-collect.mjs --day 5 --date 2027-01-02` | `docs/phases/v0.9.0/observations/day-5-2027-01-02.json` | 待 01-02 09:00 自动化生成                  |
| 6   | 2027-01-03 | `node scripts/beta-daily-collect.mjs --day 6 --date 2027-01-03` | `docs/phases/v0.9.0/observations/day-6-2027-01-03.json` | 待 01-03 09:00 自动化生成                  |
| 7   | 2027-01-04 | `node scripts/beta-daily-collect.mjs --day 7 --date 2027-01-04` | `docs/phases/v0.9.0/observations/day-7-2027-01-04.json` | 待 01-04 09:00 自动化生成                  |

不写盘复核（不覆盖证据文件）：在命令末尾加 `--no-write`，例如 `node scripts/beta-daily-collect.mjs --day 4 --date 2027-01-01 --no-write`。

**每日自动化**：`2cbf6b21-fae0-4ce5-be18-df7d73e37c45`「AlphaEngine 每日行动协议（G4 最小窗口 Day 4–7）」，`FREQ=DAILY;BYHOUR=9;BYMINUTE=0`，有效期 `2027-01-01` ～ `2027-01-05`，工作目录 `D:/Files/Buddy-Tencent/AlphaEngine`；01-05 09:00 仅做 Day 7 收盘复核与结论，不新增 Day 8 行。

## 2. 完整手工复核命令（等价于采集器）

将 `DATE` 替换为当日日期（Day 4=2027-01-01、Day 5=2027-01-02、Day 6=2027-01-03、Day 7=2027-01-04）：

```bash
DATE=2027-01-01
DAY_START_MS=$(( $(date -d "$DATE 00:00:00 +0800" +%s) * 1000 ))
DAY_END_MS=$(( DAY_START_MS + 86400000 ))
echo "DATE=$DATE DAY_START_MS=$DAY_START_MS DAY_END_MS=$DAY_END_MS"
# 2027-01-01 实测：1798732800000 / 1798819200000

# 1) Cron 成功率与失败码（观察表「Cron 成功率」）
d1q "SELECT status, COUNT(*) AS n FROM job_runs WHERE started_at >= $DAY_START_MS AND started_at < $DAY_END_MS GROUP BY status"
d1q "SELECT error_code, COUNT(*) AS n FROM job_runs WHERE started_at >= $DAY_START_MS AND started_at < $DAY_END_MS AND error_code IS NOT NULL GROUP BY error_code ORDER BY n DESC"

# 2) 熔断打开：瞬时 OPEN 列表与当日 CIRCUIT_OPEN 次数（观察表「熔断打开」）
d1q "SELECT breaker_key, state, failure_count, success_count, last_error_code FROM circuit_breaker_state ORDER BY breaker_key"
d1q "SELECT kind, COUNT(*) AS n FROM incident_log WHERE created_at >= $DAY_START_MS AND created_at < $DAY_END_MS GROUP BY kind"

# 3) 安全暂停与恢复（观察表「安全暂停」）
d1q "SELECT kind, message, created_at FROM incident_log WHERE created_at >= $DAY_START_MS AND created_at < $DAY_END_MS AND kind IN ('PAUSE','RESUME') ORDER BY created_at ASC"

# 4) 限流拒绝（观察表「限流拒绝」；incident 与 provider_call_log 双源交叉）
d1q "SELECT source, error_code, COUNT(*) AS n FROM provider_call_log WHERE observed_at >= $DAY_START_MS AND observed_at < $DAY_END_MS AND error_code IS NOT NULL GROUP BY source, error_code ORDER BY n DESC"

# 5) 资源采样峰值、D1 读/写行数与外部调用（观察表「资源采样」「D1 读/写行数」「外部调用」）
d1q "SELECT MAX(duration_ms) AS max_duration_ms, SUM(d1_read_rows) AS d1_read_rows, SUM(d1_write_rows) AS d1_write_rows, SUM(external_calls) AS external_calls, COUNT(*) AS samples FROM resource_usage_sample WHERE recorded_at >= $DAY_START_MS AND recorded_at < $DAY_END_MS"

# 6) 纯模拟账户对账（观察表「账户差异」；全 0 才判零差异）
d1q "SELECT (SELECT COUNT(*) FROM ledger_entry) AS ledger, (SELECT COUNT(*) FROM sim_order) AS orders, (SELECT COUNT(*) FROM position) AS positions"

# 7) 数据源分布（T4 判据）
d1q "SELECT status, COUNT(*) AS n FROM source_status GROUP BY status"

# 8) 健康探针（观察表「健康探针」；走默认代理，不得含密钥或堆栈）
curl -sS --max-time 20 "$WORKER_URL/health"

# 9) Access 边缘保护核验（预期均 302）
for p in /dashboard/ /api/v1/overview /api/v1/portfolio/risk; do
  printf "%-30s " "$p"
  curl -sS -o NUL -w "HTTP %{http_code}\n" --max-time 15 "$WORKER_URL$p"
done

# 10) GitHub Actions 近 24h schedule 成功率（精确按 created_at 过滤，直连）
SINCE=$(date -u -d '24 hours ago' +%Y-%m-%dT%H:%M:%SZ)
node -e '
const cp=require("child_process"), token=process.env.GH_TOKEN, since=process.argv[1];
let out=[];
for(let page=1;page<=5;page++){
  const s=cp.execFileSync("curl",["--noproxy","*","-sS","--max-time","30","-H","Authorization: Bearer "+token,
    "-H","Accept: application/vnd.github+json",
    `https://api.github.com/repos/StephenRay-2025/MinerLab/actions/runs?event=schedule&per_page=100&page=${page}`],{encoding:"utf8",maxBuffer:50*1024*1024});
  const runs=JSON.parse(s).workflow_runs||[]; out.push(...runs);
  if(!runs.length||runs[runs.length-1].created_at<since) break;
}
const r=out.filter(x=>x.created_at>=since);
console.log(JSON.stringify({total:r.length,success:r.filter(x=>x.conclusion==="success").length,latestId:r[0]?.id??null}));
' "$SINCE"
```

**T1–T4 显式判据**（`OPERATING_SYSTEM.md` §3，采集器已内置纯函数）：

- T1：当日 `job_runs` 成功率 < 99% 或出现 `ALL_SOURCES_FAILED`
- T2：当日存在未恢复的 `PAUSE`，或 `RESUME - PAUSE` > 30 分钟
- T3_REVIEW：`ledger_entry`/`sim_order`/`position` 非零需立即对账
- T4：单源 `RATE_LIMIT_EXCEEDED` 或 `EXCHANGE_NOT_AVAILABLE` ≥ 3 次

## 3. 派生证据路径与写入位置

| 证据类型                            | 路径                                                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 逐日原始证据 JSON                   | `docs/phases/v0.9.0/observations/day-N-YYYY-MM-DD.json`（N=4..7，已加入 `.prettierignore`，机器生成不重排） |
| Beta 观察表当日行与最小窗口运行计划 | `docs/phases/v0.9.0/BETA_OBSERVATION.md`                                                                    |
| 可量化指标台账当日行                | `D:/Files/Buddy-Tencent/AlphaEngine/METRICS_LEDGER.md`                                                      |
| 最小窗口阶段结论与 G4 判定同步      | `docs/phases/v0.9.0/BETA_OBSERVATION.md`「最小窗口阶段结论」、`docs/operations/PHASE_G0_G4_VERIFICATION.md` |
| 命令模板与任务口径                  | `docs/phases/v0.9.0/BETA_TODO_COMMANDS.md`、任务 #75                                                        |

## 4. Day 7 收盘复核与最小窗口结论（2027-01-05）

```bash
# 1) 不新增 Day 8 行，先确认 Day 7 全天证据文件存在且 unavailable=[]
node -e 'const d=require("./docs/phases/v0.9.0/observations/day-7-2027-01-04.json");console.log(JSON.stringify({day:d.day,date:d.date,unavailable:d.unavailable,triggers:d.triggers,actions:d.actions},null,2));'

# 2) 全窗口确定性验证与红线核查
cd "$PROJECT" && pnpm format:check && pnpm -r --if-present typecheck && pnpm test && pnpm --filter @memelab/worker exec wrangler deploy --dry-run --env production
grep -n "SIM_ONLY\|BLOCKED_CAPABILITIES" apps/worker/src/trading/sim-guard.ts

# 3) 汇总 Day 1–7 真实观察行（不得补造 2026-12-30）
grep -E '^\| [1-7] ' docs/phases/v0.9.0/BETA_OBSERVATION.md
```

填写 `BETA_OBSERVATION.md`「最小窗口阶段结论」5 项：观察天数、故障可恢复或安全暂停、资源符合免费额度、无法解释账户差异为 0、值班人/复核人/日期；同步更新 `PHASE_G0_G4_VERIFICATION.md` 的 G4 判定。须如实披露 2026-12-30 无观察行，最小窗口 7 个记录日不等于 7 个连续自然日，G4「连续 ≥30 天、调度成功率 ≥99%」仍归 #76/#85。

## 5. 异常处置

- 若证据 JSON 的 `unavailable` 含 `d1:*`：先核对环境变量或 `.env` 中 `CF_TOKEN` 是否存在且含 D1 读权限，再确认使用 `--noproxy '*'` 直连，重跑同一日命令覆盖证据文件；禁止把凭据缺失误写为 0 或直接跳过。
- 若 `unavailable` 含 `/health` 或 `access:*`：核对默认代理是否可用（`curl -sS --max-time 10 "$WORKER_URL/health"`），不要改用 `--noproxy '*'` 访问 Worker 域名。
- Windows 下 curl 丢弃响应体使用 `-o NUL`；`-o /dev/null` 在原生 curl.exe 下会触发写入错误（exit 23）。
