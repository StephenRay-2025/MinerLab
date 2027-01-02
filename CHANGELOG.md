# MemeLab 变更记录（G0–G4 与 Beta）

根变更日志，按日期倒序汇总 v0.9.0 之后 AlphaEngine G0–G4 与 Beta 观察的变更与验证记录；v0.2.0–v0.9.0 的逐版本明细见 `docs/phases/vX.Y.0/CHANGELOG.md` 与 `docs/ACCEPTANCE_SUMMARY.md`。

## 2027-01-02（22:52）— OP-1～OP-4/OP-7 收敛与 G4 验收推进

- **OP-1 安全窗口恢复**：21:33 `safetyPaused=true`（`CIRCUIT_OPEN:provider:dex_screener`，持续约 58 分钟，命中 T2/P1）；Actions run `53311362588` 可信出口回推触发 `RESUME` 事件 `4313b025-0bfe-4a1a-b8d4-8616f71862bf`，22:35 `/health` `safetyPaused=false`、`reason=null`。
- **OP-2 T4 收敛**：依据 Actions run `53311585081` 出口探测（`ok=16 failed=10`），提交 `a2dd14a` 将出口目标 26→16、边缘目标收敛为空（策略 C `EGRESS_ONLY`），剔除持续 451/429/404/SYMBOL_NOT_FOUND 的 binance、binance_futures、geckoterminal、yahoo_finance、deribit、okx_options 与两个未挂牌符号；6 个历史 OPEN 均属已收敛源，derivative 类无活跃源如实披露。
- **OP-3 T1 修复**：新增 `src/discovery/ticker-fallback.ts`，发现上游全失败时从真实 fresh Ticker 构造回退候选，打通「行情→发现→风险→信号→模拟单」目标链；收敛版部署后 D1 `job_runs` 5/5=100%（`error_code` 全 null），Actions run `53312724790`/`53312756651`/`53312790308`/`53312823569`/`53312859132` 全 success；生产 `token=8`、`risk_evaluation=4`、`signal=15`、`sim_order=9`、`ledger_entry=19`，`cash=ledger_sum=7553.193568890078`（discrepancy=0）。
- **OP-4/OP-7**：新增真实 D1 集成演练 `tests/integration/kill-switch-drill-d1.test.ts`（提交 `6c4fa81`）覆盖激活→`KILL_SWITCH_ACTIVE` 拒绝→账本零漂移→解除→恢复成交；`SIM_ONLY` 与 6 项黑名单未改，红线复核通过。
- **OP-8 提案**：新增 `ADR-0015-personal-paper-scope.md`（个人模拟盘不申请 G5、维持 `SIM_ONLY`），状态为提案待所有者书面确认，章程口径未静默变更。
- **验证**：全仓 **222 用例全绿**（worker 217 + dashboard 5），format / typecheck / schema / build / 生产 dry-run 全通过；构建 `0637ffd8` success，15 段迁移。剩余 OP-5（30 天时间窗口）与 OP-6（所有者 OTP 登录态）。

## 2027-01-02（16:48）— ENG-1～ENG-5 个人模拟盘执行链投产

- **ENG-3 虚拟资金基线**：迁移 `0015_paper_trading_baseline.sql` 新增 `paper_trading_config`（版本+证据）与 `paper_order_event`；默认 10,000 USDT 虚拟资金、taker 0.1%、保守滑点 10bps，幂等初始化 `sim_account` 与 DEPOSIT 流水（`src/services/paper-trading-service.ts`）。
- **ENG-1 模拟下单执行器**：新增 `POST /api/v1/paper-trading/orders`、`/run`、`/baseline`、`GET /status`、`/replay/:orderId`（均受 Access 保护），`submitOrder` 复用 `submitSimOrder`（Kill Switch → 预算/持仓 → 组合风控 → 单事务账本），拒绝与成交均落 `paper_order_event`；外部调度白名单新增 `task=paper`（`.github/workflows/scheduler.yml`）。
- **ENG-2 三策略实时信号**：`src/services/live-strategy-service.ts` 由真实历史 Ticker 构造只读升序 OHLCV，调用 `runStrategiesParallel` 落 `ring_score`/`momentum_breakout`/`mean_reversion` 信号，健康源为 0 时禁买。
- **ENG-4 实时撮合输入**：`src/trading/paper-execution.ts` 纯函数 `buildConservativeOrderBook` 仅用真实 bid/ask 或显式滑点口径与当日成交额 1% 深度，缺失流动性返回 `unavailable` 不臆造；`orderAmountForSignal` 显式定量。
- **ENG-5 前台视图**：生成式客户端接入 5 个端点，Dashboard 新增 `/dashboard/paper-trading`（基线/对账、执行周期、手工下单、订单与拒绝原因、审计回放、实时策略统计）。
- **验证**：新增 8 项纯函数单测 + 4 项真实 D1 集成测试，全仓 **217 用例全绿**（worker 212 + dashboard 5），format / typecheck / schema / build / 生产 dry-run 全通过；生产构建 `e5894fd9` success、15 段迁移，Actions run `53274130659` 实测 3 笔三策略 `FILLED` 模拟单、`signal=3`、`ledger_entry=7`、`audit_log=11`，`cash=ledger_sum=8996.997870989191`（discrepancy=0），`SIM_ONLY` 未改动。提交 `a8365ac`、`28fb19f`。检查清单 ENG 更新为 5/5、VER 更新为 5/9。

## 2027-01-02 — 个人模拟盘检查清单与 Day 5 观察

- **范围判定**：个人小规模模拟盘目标锁定 G4（`SIM_ONLY` 持续生效），G5 受控实盘不适用；「第 1 条授权没拿到」作为 EX-1 写入 `D:/Files/Buddy-Tencent/AlphaEngine/PAPER_TRADING_CHECKLIST.md`，并注明 `CHARTER.md` §5 禁止静默降门槛、正式改章程须先提交 ADR 经所有者确认。
- **检查清单**：落盘 5 项工程闭环（ENG-1～5，0/5）与 9 项验证（VER-1～9，3/9 通过：VER-1/2/6），附当前实测、证据路径与复验命令；第一动作为 ENG-1 + ENG-3（下单执行器 + 模拟账户与虚拟资金基线）并补真实 D1 集成测试。
- **Day 5 观察**：自动化采集器产出 `docs/phases/v0.9.0/observations/day-5-2027-01-02.json`（`unavailable=[]`，9 项 D1 查询全成功）；`/health` `checkedAt=1798852319579`、8 healthy / 8 down、6 按源 OPEN；D1 `job_runs` 7/10=70.0%（T1 命中，含 `ALL_SOURCES_FAILED`）、Actions 23/23=100%；账本三表 0/0/0；205 用例与生产 dry-run 全绿。G4 判定维持未通过，#75 保持 `in_progress`。
- **同步**：更新根 `README.md` 为当前状态并新建本变更日志。

## 2027-01-01 — Day 4–7 最小窗口启动、凭据闭环与命令归档

- `505754a`：新增确定性采集器 `scripts/beta-daily-collect.mjs`，按 GMT+8 日界采 9 项 D1 查询、Actions 近 24h `schedule` 精确分页、`/health` 与 Access 302，纯函数判定 T1/T2/T3_REVIEW/T4，输出证据 JSON 与建议行；更新每日 09:00 自动化「AlphaEngine 每日行动协议（G4 最小窗口 Day 4–7）」，有效期 2027-01-01 ～ 01-05（01-05 只做 Day 7 收盘结论）。
- `3fb241f`：采集器支持从本地 `.env`（已 gitignore）读取 `CF_TOKEN`，修复 09:03 自动化运行态无凭据导致 9 项 D1 `unavailable` 的问题；21:05 复跑 `--day 4 --date 2027-01-01` 覆盖 `observations/day-4-2027-01-01.json`（`unavailable=[]`：D1 14/20=70.0%、7 按源 OPEN / `CIRCUIT_OPEN` 3、`PAUSE` 0、账本 0/0/0、Actions 24/24）；`.env.example` 补占位说明，证据目录加入 `.prettierignore`。
- `1d1d273`：新增 `docs/phases/v0.9.0/BETA_DAY4_7_COMMANDS.md`，归档公共双通道环境、Day 4–7 一键命令与逐日证据路径、等价手工全套命令、T1–T4 判据、派生写入位置、Day 7 收盘复核与异常处置；文档中 `d1q` 函数已实跑验证。

## 2026-12-31 — G0–G4 阶段验证、D1–D12 报告与最小窗口启动

- `3bf1e55`：新增 `docs/operations/PHASE_G0_G4_VERIFICATION.md`（按 D1–D12 报告体例逐项 DoD 核对：G0/G1/G2/G3 通过，G4 工程联动通过但 Gate 未通过，G5 未启动）与四项待办 #85/#75/#76/#86 清单；补齐 `BETA_OBSERVATION.md` Day 3 与 `METRICS_LEDGER.md` 的全部「未采集」D1 明细（9 healthy / 7 down、job_runs 9/12、调用日志 81 次、资源采样 6 行全 0ms、账本三表 0 行、暂停 4h35m33s 精确事件 ID）。
- `e92ceac`：新增 `docs/operations/GATE_VERIFICATION_REPORT.md`（D1–D12 交付闸门 12/12 全空与生产证据快照）；`d170845`：G4 出口失败驱动按源熔断、`isFreshEgressTicker` 新鲜度保护、`DATA_CHAIN_UNAVAILABLE` 数据链质量闸与 `GET /api/v1/egress/link`（ADR-0014，205 用例全绿，Actions run `52703690950` 验证 `provider:binance` OPEN 且 `safetyPaused=false`）。
- 同日启动 G4 最小窗口 Day 4–7：固化双通道约束（Worker 走默认代理、Cloudflare/GitHub API `--noproxy '*'` 直连），并披露 12-30 无观察行、最小窗口 7 天不等于 7 个连续自然日。

## 2026-12-30 — G3 组合风控、Kill Switch 与前台闭环

- `0790985`（ADR-0013、迁移 `0013`）：8 项组合限额纯函数引擎、显式规则与稳定拒绝码、`kill_switch_state` 单行 `global`、`risk_daily_stat` 事务日统计、Kill Switch 联动安全暂停与审计事件、交易前预算校验顺序与同毫秒暂停排序修复，199 用例全绿。
- `cc2cc03`（迁移 `0014`）：显式相关性组配置 `portfolio_correlation_group`（默认空表不臆造相关性）与 `POST /api/v1/portfolio/correlation-groups`；Dashboard `/dashboard/portfolio-risk` 风控控制台经生成式 OpenAPI 客户端接入，200 用例全绿。
- `a824134`：补入 SafeTrade `QTC/USDT → qtcusdt` Actions 出口目标（26 目标），Actions run `52660084661` 与 D1 真实落库 0.3167。

## 2026-12-29 — G1 多资产数据层与 G2 策略回测

- G1（`ADR-0011`、迁移 `0009`–`0012`）：4 类资产各 ≥2 healthy 源、16 源统一 Ticker 契约、26 个出口目标、SafeTrade curl TLS 指纹适配；`PEARL/USDT`、`PEARL/BTC`、`QUANTUS/USDT`、`QTC/USDT` 真实落库。
- G2（`ADR-0012`）：3 策略注册表与跨资产标准化回测，12 组 `noLeakage=12/12`、双次哈希一致；样本功效不足（0–1 笔/组）已披露，不得用于策略上线。

## 2026-12-22 — v0.9.0 Hardening & Beta 基线

- 完成 v0.2.0–v0.9.0 全部实现与代码验收，`SIM_ONLY` 守卫、能力黑名单、Access 保护、安全审查与备份恢复演练闭环；明细见 `docs/ACCEPTANCE_SUMMARY.md` 与 `docs/phases/v0.2.0/CHANGELOG.md` ～ `v0.9.0/CHANGELOG.md`。
