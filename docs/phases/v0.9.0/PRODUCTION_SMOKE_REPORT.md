# 生产烟测报告（2026-12-28）

- 环境：Cloudflare Workers 生产（`minerlab`，`https://minerlab.tishaheen988.workers.dev`），D1 `memelab-db`（`bd532733-fc03-4553-a406-fd3736bddb05`）
- 代码基线：`main` 分支 `fd7d28b` 之后的 `780e562`（调度缺失密钥故障止血与恢复文档）
- 触发方式：恢复 `Scheduler` 工作流（`disabled_manually` → `active`）后，手动 `workflow_dispatch` 运行 `task=market`
- Actions 运行 ID：`52208265339`，结论：`success`
- 依据清单：`docs/operations/RUNBOOK.md` §6.4

## 1. 烟测结论

**通过**：签名调度链路、Actions 出口采集、HMAC 回推、D1 落库、`/health` 数据链与安全 fail-closed 均符合预期。
**未闭环**：Cloudflare Access 账户尚未启用，清单第 5 步「经 Access 登录 `/dashboard/` 且同源 `/api/v1/overview` 返回 200」暂不具备验证条件；管理 API 当前保持 401 保护。

## 2. 逐项核验结果

| #   | 清单项                   | 结果 | 证据                                                                                                                                  |
| --- | ------------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | 烟测前基线               | 通过 | `/health` 200；D1 `d1_migrations=8`、`job_runs=0`、`market_ticker=0`、`provider_call_log=0`、`task_lease=0`、`source_status=5`        |
| 2   | 未签名 / 未鉴权拒绝      | 通过 | 无签名 `POST /api/internal/trigger` → 401；未登录 `GET /api/v1/system/info` → 401；伪造 `Cf-Access-Authenticated-User-Email` 头 → 401 |
| 3   | Actions 出口与签名回推   | 通过 | `egress collector done: ok=2 failed=3 probe=false`；5 个 `ingest ... status=200`；`trigger task=market status=202`                    |
| 4   | D1 落库                  | 通过 | `job_runs=1`、`market_ticker=3`、`provider_call_log=6`、`task_lease=6`（烟测前均为 0）                                                |
| 5   | Dashboard 与 Access 登录 | 部分 | `/dashboard/` → 200；Access 账户未启用（`access.api.error.not_enabled`），登录后 `/api/v1/*` 200 待验证                               |
| 6   | 安全与路由隔离           | 通过 | `/` 与 `/openapi.json` → 401；`git status` 干净；行情 `raw` 中 `baseToken`/`quoteToken` 已 `[REDACTED]`                               |

## 3. Actions 出口采集明细

| 数据源          | 标的     | 结果                     | 耗时   | 回推状态       |
| --------------- | -------- | ------------------------ | ------ | -------------- |
| `binance`       | BTC/USDT | `EXCHANGE_NOT_AVAILABLE` | 892ms  | 200（failure） |
| `binance`       | ETH/USDT | `EXCHANGE_NOT_AVAILABLE` | 627ms  | 200（failure） |
| `bitget`        | BTC/USDT | **200**                  | 340ms  | 200（ticker）  |
| `geckoterminal` | SOL      | `EXCHANGE_NOT_AVAILABLE` | 1828ms | 200（failure） |
| `solana_rpc`    | WSOL     | **200**                  | 83ms   | 200（ticker）  |

另有生产 Worker 边缘出口的 `dex_screener` 采集成功，计入 `/health` 的 3 个健康源。

**日志误报辨析**：Actions 日志中出现 `echo "::error::MEMELAB_WORKER_URL / MEMELAB_TRIGGER_SECRET not configured"` 为工作流脚本源码行回显（文本含 `::error` 字面量），并非实际报错；同一步后续输出 `ingest status=200` 与 `trigger status=202`，任务结论 `success`。

## 4. 生产 D1 与 `/health` 结果

- `job_runs`：`28d663bd-9826-4dfe-b096-de6d78c50afd`，`market-ticker-collection`，`trigger_type=cron`，`status=success`，`duration_ms=2839`，`metadata_json={"succeeded":1,"failed":0,"skipped":0,"targets":1}`。
- `market_ticker` 新增 3 条：
  - `bitget` `BTC/USDT` 48716.87（quality=`fresh`）
  - `dex_screener` `SOL/USDC` 59.44（quality=`fresh`）
  - `solana_rpc` `So11111111111111111111111111111111111111112` 0（账户余额口径，与出口探测一致）
- `source_status`（5 条）：`bitget`、`dex_screener`、`solana_rpc` 为 `healthy`；`binance`、`geckoterminal` 为 `down`，`last_error_code=EXCHANGE_NOT_AVAILABLE`（如实标记，未伪造健康）。
- `/health` 200：`status=ok`、`safetyPaused=false`、`activeLeases=0`、`circuit.openCount=0`、`dataChain.healthySources=3`、`downSources=2`、`unconfiguredSources=0`、`totalSources=5`、`recentFailedJobs=0`、`recentJobRuns=1`。

## 5. 前置修复与配置状态

- 根因：GitHub 仓库 Secret `MEMELAB_TRIGGER_SECRET`（仓库密钥）未配置，所有 cron 在 `Call signed Worker trigger endpoint` 步骤报 `MEMELAB_WORKER_URL / MEMELAB_TRIGGER_SECRET not configured` 并退出；已通过 `/actions/workflows/468746976/disable` 止血，配置同值共享密钥后通过 `/enable` 恢复为 `active`。
- 共享密钥已由所有者在两侧写入：`TRIGGER_SECRET`（Worker Secret）与 `MEMELAB_TRIGGER_SECRET`（GitHub 仓库 Secret）。密钥值不入库、不写日志。
- `Variables.MEMELAB_WORKER_URL = https://minerlab.tishaheen988.workers.dev`。
- Dashboard 同域托管于 `/dashboard/*`，`ALLOWED_ORIGIN` 与该同源 URL 一致。

## 6. 剩余待办：Cloudflare Access 配置

账户 Access 尚未启用；按 `docs/operations/RUNBOOK.md` §6.2 在 Dashboard → Zero Trust → Access 启用 Access，并针对 `minerlab.tishaheen988.workers.dev` 配置 Self-hosted 应用与邮箱 Allow 策略。

关键约束：**必须为 `/health` 与 `/api/internal/*` 配置公开路径覆盖（Public path overrides）**，否则 Cloudflare Actions 的 HMAC 签名回推与内部触发会被 Access 登录页拦截，导致定时调度再次失败。完成配置后复验清单第 5 步：未登录 `/api/v1/system/info` 401、`/dashboard/` 跳转登录；登录后 `/dashboard/` 与同源 `/api/v1/overview` 200；`/health` 200 且 Actions `task=health` 仍 202。
