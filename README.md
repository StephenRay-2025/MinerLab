# MemeLab

AlphaEngine 个人小规模模拟盘的执行基座，运行在 Cloudflare（Workers + D1 + GitHub Actions）上。当前目标锁定 **G4（24×7 纸面运行）**，生产代码持续维持 `SIM_ONLY` 代码级守卫，无任何真实交易路径、无资金划转或提现能力。

- 当前时间口径：2027-01-02 22:52 GMT+8
- 生产地址：`https://minerlab.tishaheen988.workers.dev`
- 阶段判定：**G0/G1/G2/G3 通过；G4 工程联动通过且模拟盘执行链已投产，但 Gate 未通过；G5 个人模拟盘不适用**
- 检查清单：`D:/Files/Buddy-Tencent/AlphaEngine/PAPER_TRADING_CHECKLIST.md`（EX-1 已判定「第 1 条授权没拿到、个人模拟盘不适用」，ENG 5/5、VER 8/9，OP-1～4/7 已闭环；完整 D1–D12 与操作准备清单见 `D1_D12_PAPER_TRADING_CHECKLIST.md`）

## 当前状态摘要

| 维度 | 实测状态 | 证据 |
| ---- | -------- | ---- |
| 资产与数据源 | 16 个只读源、9 healthy / 7 down；OP-2 依据 Actions run `53311585081` 将出口目标 26→16、边缘收敛为空（`EGRESS_ONLY`），6 个历史按源 OPEN 均属已收敛源 | `docs/phases/v0.9.0/BETA_OBSERVATION.md`、`observations/day-5-2027-01-02.json` |
| 策略与回测 | 3 策略注册表，12 组跨资产回测 `noLeakage=12/12`、双次哈希一致；样本功效不足已披露，不得用于上线 | `docs/phases/G2_CROSS_ASSET_BACKTEST_REPORT.md` |
| 风控与 Kill Switch | 8 项组合限额 + 显式相关性组 + 事务日统计 + Kill Switch 联动安全暂停 + 数据链质量闸 + Dashboard 风控控制台 | `ADR-0013`、`ADR-0014`、`/dashboard/portfolio-risk` |
| 出口回推联动 | 失败回推驱动按源熔断、回推新鲜度保护、`GET /api/v1/egress/link`；单源失败不升级全局暂停 | `ADR-0014`、Actions run `52703690950` |
| Beta 观察 | Day 1–5 真实记录日（12-30 无观察行）；最小窗口 Day 4–7 进行中，Day 5 `unavailable=[]` | `BETA_OBSERVATION.md`、`METRICS_LEDGER.md` |
| 模拟盘执行链 | ENG-1～5 全部投产（迁移 `0015`）：虚拟资金基线 v1（10,000 USDT）、三策略实时信号、保守盘口撮合、手工/自动下单端点与 Dashboard `/paper-trading`；生产累计 9 笔 `FILLED`、`cash=ledger_sum=7553.193568890078` 零差异 | `a8365ac`、`28fb19f`、`tests/integration/paper-trading-d1.test.ts` |
| 调度与账本 | 收敛版部署后 D1 `job_runs` 5/5=100%（T1 解除），Actions 五任务全 success；当日累计仍含收敛前失败；账本对账零差异（`discrepancy=0`） | `observations/day-4-2027-01-01.json`、`day-5-2027-01-02.json`、生产 D1 对账查询 |
| 红线 | `SIM_ONLY` 与 6 项 `BLOCKED_CAPABILITIES` 恒定生效；`/api/v1/*` 受 Cloudflare Access 保护（302） | `apps/worker/src/trading/sim-guard.ts`、`middleware/auth.ts` |

**G4 未通过原因**：仅剩 VER-9 连续 ≥30 天纸面运行（观察 5/30 记录日且 12-30 无观察行）与 OP-6 所有者 Access OTP 登录态确认；OP-1 安全窗口已恢复、OP-2/3 T4 与 T1 已收敛、OP-4 停机演练工程链路已验证、OP-7 红线复核通过。外部授权需求为 0 项（G5 受控实盘不适用，见 `AlphaEngine/CHARTER.md` §2/§3/§5 与检查清单 EX-1；章程正式变更须先提交 ADR 并经所有者确认）。

## 架构与技术栈

- Monorepo（pnpm workspaces）：`apps/worker`（API + Cron + 触发端点）、`apps/dashboard`（Vite + React 18）、`packages/contracts`（Zod 统一契约）
- Worker：Hono + Chanfana 2.8.3（OpenAPI 3.1 自动生成与请求校验）+ Zod
- 数据库：Cloudflare D1，**15 段迁移 0001–0015**（`d1_migrations` 内置）；生产 `database_id` 已配置，远程迁移由 Wrangler 管理
- 前端契约：`@hey-api/openapi-ts` 由 `apps/worker/openapi.json` 生成类型客户端，Dashboard 含 `/dashboard/portfolio-risk` 风控控制台与 `/dashboard/paper-trading` 模拟盘执行页
- 测试：Vitest + `@cloudflare/vitest-pool-workers`（真实 Workers 运行环境 + 隔离 D1）；Dashboard 单测用 Vitest + jsdom；**222 项用例全绿**（worker 217 + dashboard 5）
- 调度：Worker `scheduled` 健康/加固入口 + GitHub Actions `scheduler.yml` 以 HMAC 签名调用 `POST /api/internal/trigger`，并在 Actions 出口采集被封源后签名回推 `POST /api/internal/ingest`
- 决策记录：`docs/decisions/ADR-0001` ～ `ADR-0014` 已接受；`ADR-0015` 个人模拟盘范围口径提案待所有者确认

## 两项既定工程决策

1. **API 响应格式**：统一 MemeLab 信封，成功 `{ok:true,data,meta:{requestId}}`，失败 `{ok:false,error:{code,message,details},meta:{requestId}}`。稳定字符串错误码（如 `7001 -> VALIDATION_ERROR`），不向客户端返回堆栈或内部信息。
2. **OpenAPI 文档页**：本地/预览公开（`/`、`/openapi.json`）；生产纳入 Cloudflare Access 保护，Worker 侧校验 `Cf-Access-Authenticated-User-Email` 做纵深防御。

## API 端点（26 路径，OpenAPI 3.1）

- 公开：`GET /health`（含加固、熔断与数据链摘要，不含密钥或堆栈）
- 系统：`/api/v1/system/info`、`/api/v1/system/status`、`/api/v1/sources`、`/api/v1/hardening/status`、`/api/v1/incidents`、`/api/v1/egress/link`
- Dashboard 读取：`/api/v1/overview`、`/api/v1/markets/tickers`、`/api/v1/tokens`、`/api/v1/tokens/:tokenId`、`/api/v1/signals`、`/api/v1/portfolio`、`/api/v1/trades`、`/api/v1/risk/evaluations`
- 回测读取：`/api/v1/backtests`、`/api/v1/backtests/:runId`
- 组合风控管理：`GET /api/v1/portfolio/risk`、`POST /api/v1/portfolio/kill-switch`、`POST /api/v1/portfolio/risk/limits`、`POST /api/v1/portfolio/correlation-groups`
- 个人模拟盘执行：`GET /api/v1/paper-trading/status`、`POST /api/v1/paper-trading/orders`、`POST /api/v1/paper-trading/run`、`POST /api/v1/paper-trading/baseline`、`GET /api/v1/paper-trading/replay/:orderId`
- 内部触发：`POST /api/internal/trigger`（含 `task=paper`）、`POST /api/internal/ingest`（HMAC 签名）；全部 `/api/v1/*` 受 Access 保护；完整契约见 `apps/worker/openapi.json`

## 本地开发与验证

```bash
pnpm install
pnpm cf-typegen            # 由 wrangler.jsonc 生成 Env 类型
pnpm --filter @memelab/worker seedLocalDb   # 应用本地 D1 迁移
pnpm dev                   # 本地 Worker（http://localhost:8787）
pnpm --filter @memelab/dashboard dev        # Dashboard（VITE_API_BASE_URL 指向 Worker）

pnpm format:check          # Prettier
pnpm -r --if-present typecheck
pnpm test                  # 222 全绿（worker 217 + dashboard 5）
pnpm schema                # 导出 apps/worker/openapi.json
pnpm run build:dashboard   # 前端构建
pnpm --filter @memelab/worker exec wrangler deploy --dry-run --env production
```

**网络与凭据约束**（2026-12-31 实测）：生产 Worker 域名走默认代理 `HTTP_PROXY`/`HTTPS_PROXY`（直连 DNS 污染超时）；Cloudflare API 与 GitHub API 用 `--noproxy '*'` 直连（默认代理导致 schannel TLS 握手失败）。Beta 采集器 `scripts/beta-daily-collect.mjs` 从环境变量或本地 `.env`（已 gitignore）读取 `CF_TOKEN`，`GH_TOKEN` 自动从 `git credential` 读取；Windows 下 curl 丢弃响应体用 `-o NUL`。

## Beta 最小窗口与证据路径

- 每日 09:00 自动化「AlphaEngine 每日行动协议（G4 最小窗口 Day 4–7）」有效期 2027-01-01 ～ 01-05：Day 4=01-01、Day 5=01-02、Day 6=01-03、Day 7=01-04；01-05 仅做 Day 7 收盘复核与最小窗口结论，不新增 Day 8 行。
- 逐日一键命令：`node scripts/beta-daily-collect.mjs --day <N> --date <YYYY-MM-DD>`；原始证据 `docs/phases/v0.9.0/observations/day-N-YYYY-MM-DD.json`（已加入 `.prettierignore`）。
- 完整命令与派生证据路径：`docs/phases/v0.9.0/BETA_DAY4_7_COMMANDS.md`；观察口径与结论：`docs/phases/v0.9.0/BETA_OBSERVATION.md`、`D:/Files/Buddy-Tencent/AlphaEngine/METRICS_LEDGER.md`。
- 纪律：采集失败记 `unavailable` 与「未采集」，禁止填 0 或补造；12-30 无观察行，7 个记录日不等于 7 个连续自然日。

## 文档索引

-   变更记录：`CHANGELOG.md`（G0–G4 与 Beta 汇总）；各版本阶段日志 `docs/phases/v0.2.0/CHANGELOG.md` ～ `v0.9.0/CHANGELOG.md`
-   冻结路线图：`ROADMAP.md`；版本验收汇总：`docs/ACCEPTANCE_SUMMARY.md`
-   架构决策：`docs/decisions/README.md`（ADR-0001 ～ ADR-0014 已接受；ADR-0015 提案待确认）
-   阶段文档：`docs/phases/v0.2.0/` ～ `v0.9.0/`、`docs/phases/G1_MULTI_ASSET_PLAN.md`、`G2_CROSS_ASSET_BACKTEST_REPORT.md`
-   验证与运维：`docs/operations/`（RUNBOOK / SECURITY_REVIEW / BACKUP_RESTORE / DELIVERY_GATE_CHECKLIST / GATE_VERIFICATION_REPORT / PHASE_G0_G4_VERIFICATION）
-   AlphaEngine 治理：`D:/Files/Buddy-Tencent/AlphaEngine/`（CHARTER / OPERATING_SYSTEM / DAILY_PROTOCOL / METRICS_LEDGER / PAPER_TRADING_CHECKLIST）
