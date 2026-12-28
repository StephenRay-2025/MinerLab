# MemeLab v0.2.0–v0.9.0 验收结论汇总

- 日期：2026-12-22
- 依据：冻结版 `ROADMAP.md`、`ADR-0001`～`ADR-0008`、`docs/phases/vX.Y.0/ACCEPTANCE.md`（各阶段原始验收清单）
- 范围：v0.2.0 Market Data 至 v0.9.0 Hardening & Beta；v0.1.0 骨架作为工程底座不在本表内
- 说明：本文件为**结论索引**，不替代各阶段验收清单；每项细节与勾选证据以对应阶段的 `ACCEPTANCE.md` / `TEST_REPORT.md` / `KNOWN_ISSUES.md` 为准

## 1. 总览

| 版本   | 主题              | 依据 ADR | Git Tag  | 验收状态                    | 当时全量用例 | 遗留项                                                                           |
| ------ | ----------------- | -------- | -------- | --------------------------- | ------------ | -------------------------------------------------------------------------------- |
| v0.2.0 | Market Data       | ADR-0001 | `v0.2.0` | 已验收                      | 33           | K01–K05（简化与能力边界，不阻塞）                                                |
| v0.3.0 | Discovery         | ADR-0002 | `v0.3.0` | 已验收                      | 47           | K01–K05（均不阻塞）                                                              |
| v0.4.0 | Risk Engine       | ADR-0003 | `v0.4.0` | 已验收                      | 61           | K01–K04（均不阻塞）                                                              |
| v0.5.0 | Scoring & Signals | ADR-0004 | `v0.5.0` | 已验收                      | 77           | K01–K04（均不阻塞）                                                              |
| v0.6.0 | Paper Trading     | ADR-0005 | `v0.6.0` | 已验收                      | 95           | K01–K04（K03 需后续关注）                                                        |
| v0.7.0 | Dashboard         | ADR-0006 | `v0.7.0` | 已验收                      | 100          | K01–K04（K02 待生产域名）                                                        |
| v0.8.0 | Backtesting       | ADR-0007 | `v0.8.0` | 已验收                      | 138          | K01–K05（K05 已随集成关闭）                                                      |
| v0.9.0 | Hardening & Beta  | ADR-0008 | `v0.9.0` | 代码已验收；Beta 观察待运行 | 142          | K01–K05（K03 已随集成关闭；K01/K02/K05 待部署；预检 P1-2/P1-3/P2-1/P2-2 已修复） |

> 说明：v0.2.0 的 `ACCEPTANCE.md` 此前未同步勾选状态，但 Tag `v0.2.0` 已在首个提交 `794ca73` 创建且后续版本持续推进；本次已补齐其状态为「已验收（项目所有者确认）」，使八个阶段文档一致。

## 2. 逐阶段验收结论

### v0.2.0 Market Data（ADR-0001，Tag `v0.2.0`）

- 5 个只读 Provider（Binance / Bitget / DEX Screener / GeckoTerminal / Solana RPC）、统一行情模型与 `normalizeSymbol`、限流退避与 429 快速失败、原始响应脱敏、`provider_call_log` 与真实 `source_status` 全部通过。
- 遗留：未对真实外部 API 联网冒烟（K01）、限流状态未跨 Cron 持久化（K02）等，属 ADR-0001 明确接受的简化。

### v0.3.0 Discovery（ADR-0002，Tag `v0.3.0`）

- CEX / Solana `getProgramAccounts` / 聚合器三路发现、地址唯一键去重、一币多池与主池选择、生命周期事件、D1 游标断点续跑、Reaper 归档全部通过。
- 测试驱动修复两个真实 bug：去重误跳同币多池、主池重算查询顺序。
- 遗留：未做真实链上/API 联网冒烟、RPC `getProgramAccounts` 限制、DEX→programId 映射有限。

### v0.4.0 Risk Engine（ADR-0003，Tag `v0.4.0`）

- 数据驱动规则表与版本切换、纯函数评分引擎、硬拒绝一票否决、缺失数据保守化（绝不推断 PASS）、`NOT_CHECKED` 显式披露与逐条证据追溯全部通过。
- 遗留：LP 锁状态 `not_checked`、Top10 集中度近似、风险 Cron 批次上限 5。

### v0.5.0 Scoring & Signals（ADR-0004，Tag `v0.5.0`）

- 三阶段策略接口、Ring Score 加权评分、Confidence（证据一致性，**非上涨概率**）、风险闸门、confirm 与去重、拒绝原因、影子运行 `signal_outcome` 全部通过。
- 测试驱动修复：REJECT 标的由「仅禁 BUY」改为「禁止任何买卖信号」。
- 遗留：未做真实行情联网冒烟、`price_after` 留待 v0.8.0 回填、权重人工配置。

### v0.6.0 Paper Trading（ADR-0005，Tag `v0.6.0`）

- 订单 7 态状态机与转换守卫、`SIM_ONLY` 代码级守卫与能力黑名单、CEX 盘口穿价与 Solana AMM 撮合、费用/滑点/部分成交、单 D1 事务账本、`client_order_id` 幂等、对账与审计重放全部通过。
- 测试驱动修复三处账务/校验问题：移除未配对 `UNLOCK` 流水、移除重复计算的 `REALIZED_PNL` 流水、预算充足性前置。
- 遗留：K03「SELL 未校验实际持仓充足性」仍是已知中等影响项，应在 v1.0.0 前评估修复。

### v0.7.0 Dashboard（ADR-0006，Tag `v0.7.0`）

- 先补齐 Worker 8 个真实业务读取端点（OpenAPI 4→12 路径），再由 `@hey-api/openapi-ts` 生成类型客户端；九类页面、统一信封解包/错误映射/仅 5xx 重试/离线提示、加载与空态全部通过。
- 12 端点 curl 冒烟 200，空数据返回 `[]`/`null`，不伪造数据。
- 遗留：未做浏览器 E2E 截图、生产 CORS/Access 待域名确认、Settings 暂无可变参数。

### v0.8.0 Backtesting（ADR-0007，Tag `v0.8.0`）

- 纯 TS 逐根循环 + 严格 `shift(1)`（第 i 根信号仅第 i+1 根开盘价成交）、`startupCandleCount` 裁剪、复用 v0.5 策略与 v0.6 撮合、指标口径固化、1/N 等权基线、70/30 切分与 walk-forward、报告覆盖与限制披露全部通过；**未杜撰 Alpha/Beta**。
- 四表落库与同输入可重复性通过真实 D1 集成测试；新增 2 个只读端点。
- 遗留：未做联网历史回填、长回测未拆批、订单簿与风险快照为模型假设；K05（端点注册与全仓回归）已由主线程集成关闭。

### v0.9.0 Hardening & Beta（ADR-0008，Tag `v0.9.0`）

- D1 租约/幂等、只进游标恢复、熔断状态机、窗口限流、安全暂停、分批清理、非破坏性备份恢复、资源采样与 `/health` 扩展、2 个只读端点、每小时维护 Cron、安全审查与运行手册全部通过。
- 集成修正：v0.1.0 `/health` 旧测试断言按扩展契约更新（保留 `status:"ok"`）。
- Beta 预检修复（2026-12-22，见 `docs/phases/v0.9.0/BETA_PREFLIGHT.md`）：Cron 接入熔断/安全暂停（全源失败由 500 改为受控跳过）、`/health` 纳入数据源与近期任务健康度、provider 调用耗时真实计量。本地复检：首次全源失败 HTTP 200 并触发熔断/暂停，第二次触发 0.25 秒零外部调用。
- **未关闭项**：Beta 观察 7–30 天（K01）、生产占位配置替换（K02）、远程备份恢复演练（K05）、线上稳定性结论。Tag `v0.9.0` 经所有者授权作为 Beta 观察起点；观察表保持空白。

## 3. 当前主干工程基线（Tag `v0.9.0`）

| 检查项                                                 | 结果                                                                                   |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `pnpm format:check` / `pnpm -r --if-present typecheck` | 通过                                                                                   |
| `pnpm test`                                            | worker 20 文件 / 137 用例 + dashboard 1 文件 / 5 用例 = **142 全绿**                   |
| `wrangler deploy --dry-run`                            | 通过                                                                                   |
| `pnpm schema`                                          | OpenAPI 3.1，**16 路径**，与 Dashboard 生成客户端契约一致                              |
| `pnpm build:dashboard`                                 | 通过                                                                                   |
| 本地 D1 迁移                                           | **0001–0008 八段齐全**                                                                 |
| 启动冒烟                                               | `/health`、`/api/v1/backtests`、`/api/v1/hardening/status`、`/api/v1/incidents` 均 200 |

## 4. 跨版本红线核对

| 红线                     | 核对结果                                                                       |
| ------------------------ | ------------------------------------------------------------------------------ |
| 无真实交易路径           | `assertSimulationOnly` 恒定抛错 + `BLOCKED_CAPABILITIES` 黑名单；安全审查通过  |
| 无私钥 / API Secret 入库 | 契约与迁移无密钥字段，`sanitizeMessage` 脱敏；安全审查通过                     |
| 缺失数据不推断安全       | v0.4.0 `worseVerdict` 使 UNKNOWN 吸收、绝不 PASS；v0.5.0 REJECT 标的禁任何信号 |
| 回测防未来数据泄漏       | `shift(1)` + `startupCandleCount` + 时间切分/滚动验证；不实现 Alpha/Beta       |
| 零新增付费成本           | 未引入 Durable Object / KV / 付费服务；DO 仅评估，引入需另开 ADR               |
| 统一信封与生产保护       | `{ok,data,meta}` 贯穿；`/api/v1/*` 与生产文档页纳入 Access 保护                |
| 无伪造业务数据           | 数据源 `not_configured`、`price_after` 与 Beta 观察表均如实留空                |

## 5. 进入 v1.0.0 Stable 前必须完成

1. ~~**决策 P1-4（部署阻塞）**~~ 已按所有者选择实施方案 B（ADR-0009）：GitHub Actions cron + HMAC 签名触发端点替代 Workers 原生 Cron，守住零新增付费成本红线；生产部署前须配置 `TRIGGER_SECRET` 与 GitHub Secrets/Variables。
2. **P1-1（数据源策略）**：策略 A 已落地（收敛到边缘可用的 DEX Screener），策略 C 已落地（ADR-0010：Actions 出口采集 + HMAC 回推，运行时如实降级）；须在自有 GitHub 仓库运行 `egress-probe` 确认 Actions 出口可达性，若仍全 403 再决定是否另开 ADR 转付费 API（详见 `docs/phases/v0.9.0/BETA_PREFLIGHT.md` 第 9 节）。
3. 替换生产占位配置（具体清单见本节附录及 `README.md`「部署前必做」）。
4. 完成连续 7–30 天 Beta 观察并附原始证据（`docs/phases/v0.9.0/BETA_OBSERVATION.md`）。
5. 评估并修复 v0.6.0 K03（SELL 持仓充足性校验）。
6. 在真实生产 D1 完成一次远程备份恢复演练（`docs/operations/BACKUP_RESTORE.md`）。

## 附录：生产占位配置替换清单

| #   | 位置                                                                         | 当前占位值                                        | 替换为                                                                                                                                          | 备注                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `apps/worker/wrangler.jsonc:20` 顶层 `d1_databases[0].database_id`           | `00000000-0000-0000-0000-000000000000`            | **已替换为 `bd532733-fc03-4553-a406-fd3736bddb05`**（2026-12-26）                                                                               | 真实 D1 `memelab-db`，远程迁移 0001–0008 已全部执行成功                                                                                                                    |
| 2   | `apps/worker/wrangler.jsonc:54` `env.production.d1_databases[0].database_id` | 同上占位 UUID                                     | **已替换为同一个真实 UUID**                                                                                                                     | 两处一致                                                                                                                                                                   |
| 3   | `apps/worker/wrangler.jsonc:44` `env.production.vars.ALLOWED_ORIGIN`         | `https://dashboard.example.com`                   | **已替换为 `https://minerlab.tishaheen988.workers.dev`**（2026-12-26）                                                                          | Dashboard 同域托管在 `/dashboard/*`，显式来源、同源请求无需跨域预检                                                                                                        |
| 4   | `apps/worker/wrangler.jsonc:45` 与 `:27` `APP_VERSION`                       | `0.1.0-foundation`                                | **已更新为 `0.9.0`**                                                                                                                            | 与 Beta 起点 Tag `/api/v1/system/info` 对齐                                                                                                                                |
| 5   | Cloudflare Access（平台侧，非代码文件）                                      | 未配置（账户显示 `access.api.error.not_enabled`） | **已配置并生效**（2026-12-28）：Self-hosted 应用 `68981f47…` 覆盖 `minerlab.tishaheen988.workers.dev`，`Allow Owner` 邮箱策略，4 条公开路径覆盖 | 与 `middleware/auth.ts` 对齐；管理 API、文档页与 Dashboard 302 跳转 Access，`/health` 与 `/api/internal/*` 放行；详见 `RUNBOOK.md` §6.2 与 `PRODUCTION_SMOKE_REPORT.md` §6 |
| 6   | Dashboard 构建环境变量 `VITE_API_BASE_URL`                                   | 未设置（默认 `""` 同源）                          | **无需设置**：Dashboard 与 API 同域，`/dashboard/*` 相对路径调用 `/api/v1/*`                                                                    | `deploy` 脚本内置 `pnpm run build:dashboard` 后再部署，保证 Workers Builds 有静态资产                                                                                      |
| 7   | `.env.example` 的 `APP_VERSION`                                              | `0.1.0-foundation`                                | **已同步为 `0.9.0`**                                                                                                                            | 仅占位示例，真实 `.env` 不提交                                                                                                                                             |
| 8   | `apps/worker/worker-configuration.d.ts`                                      | 含 `dashboard.example.com`                        | **已由 `pnpm cf-typegen` 重新生成**，含 `ASSETS: Fetcher` 与生产域名                                                                            | 生成产物                                                                                                                                                                   |
| 9   | Cloudflare Workers Builds 部署命令（平台侧）                                 | 裸 `wrangler deploy`（无 `--env`）                | **已设为 `pnpm run deploy`**（`deploy_command`，`build_command` 留空）                                                                          | 2026-12-26 通过 Builds API 生效；必须用 `run` 避免 pnpm 内置 `deploy` 命令截获参数                                                                                         |

替换后执行：`pnpm cf-typegen`、`pnpm --filter @memelab/worker migrate:remote`、`pnpm test`、`pnpm schema`，确认 `ALLOWED_ORIGIN` 与实际域名一致且无密钥入库。
