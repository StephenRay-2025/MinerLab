# ADR-0013：G3 组合级风控、Kill Switch 与事务账本闭环

- 日期：2026-12-30
- 状态：已接受（Accepted）
- 关联：`AlphaEngine/CHARTER.md` §2/§3（G3 DoD）、ADR-0005（模拟交易账本）、ADR-0008（安全暂停与恢复）
- 影响阶段：AlphaEngine G3，前置 G2 已通过，G4/G5 依赖本决策

## 1. 背景与目标

G0–G2 完成了多资产数据层、3 策略注册表与可重复跨资产回测，但交易前置仅有单笔级 `checkRiskLimits`（`maxPositionPct` 基于单笔仓位近似），缺少组合层面的单笔/日/总限额、集中度、持仓数、日止损止盈以及一键停机；同时账本对账尚无自动汇总端点。G3 DoD 要求「限额/集中度/止损止盈/Kill Switch/事务账本；故障注入无超限；对账零差异」。

## 2. 决策

1. **契约与版本化配置**：在 `@memelab/contracts` 新增 `portfolio-risk.ts`，定义 `PortfolioRiskLimits`（8 项比例/计数约束）、稳定拒绝码、Kill Switch 状态与组合状态摘要；迁移 `0013` 新增 `portfolio_risk_config`（版本号 + `limits_json` + 必填证据）、`kill_switch_state`（单行 `global`）、`risk_daily_stat`（`account_id + day_key` 当日名义金额与已实现盈亏）。限额变更必须提供 ≥4 字符证据并递增版本，写入 `audit_log`（落实章程 §2 第 6 条）。
2. **纯函数风控引擎**：`src/risk/portfolio-risk.ts` 的 `evaluatePortfolioRisk()` 为确定性纯函数，输入全部来自真实账户/仓位/当日统计；Kill Switch 优先于一切限额；日止损只阻断新增 BUY，保留 SELL 减仓通道；相关性组仅在调用方显式提供 `correlationGroups` 时生效，不臆造相关性；止盈只告警不阻断。
3. **分层接入与事务账本**：仓储层 `repositories/portfolio-risk.ts`、`服务层 services/portfolio-risk-service.ts`；`submitSimOrder` 在幂等与 Kill Switch 检查之后、原有预算（`INSUFFICIENT_CASH` / `INSUFFICIENT_POSITION`）与单笔风控之间执行组合判定，并在成交主事务内用同一 `db.batch` 原子更新 `risk_daily_stat`，保证账本/仓位/日统计一致且对账零差异。
4. **Kill Switch 一键冻结**：`ACTIVATE` 单事务写 `kill_switch_state` + `incident_log(PAUSE, "KILL_SWITCH:<reason>")` + `audit_log`；`RELEASE` 写 `RESUME` + 审计。`HardeningService.assertTaskAllowed()` 独立检查 `kill_switch_state`，因此即使策略 C 的 Actions 出口回推触发 `clearSafetyPause`，Kill Switch 仍持续冻结 `TRADING`/`SIGNAL` 等业务任务；仅 `HEALTH` 永远放行。修复 `getSafetyPause` 同毫秒事件排序（`ORDER BY created_at DESC, rowid DESC`），消除时间戳并列导致的暂停状态不确定。
5. **受保护管理端点**：`GET /api/v1/portfolio/risk`（组合状态/限额版本/敞口/对账）、`POST /api/v1/portfolio/kill-switch`（激活/解除）、`POST /api/v1/portfolio/risk/limits`（带证据变更限额），均纳入 `/api/v1/*` 的 Cloudflare Access 保护；请求体由 Chanfana `schema.request.body` 与 Zod 双重校验，客户端只看到统一错误信封，不泄露堆栈。
6. **红线不变**：`SIM_ONLY` 代码级守卫与真实交易能力黑名单未改动；不引入真实交易端点、密钥或付费依赖。

## 3. 默认限额（可在附回测证据后经版本化端点调整）

| 维度                    | 默认值 | 说明                                          |
| ----------------------- | ------ | --------------------------------------------- |
| `maxOrderNotionalPct`   | 0.25   | 单笔成交名义 ≤ 权益 25%                       |
| `maxDailyNotionalPct`   | 1.00   | 当日累计成交名义 ≤ 权益 100%                  |
| `maxTotalExposurePct`   | 0.80   | 组合总敞口 ≤ 权益 80%                         |
| `maxSingleTokenPct`     | 0.35   | 单标的集中度 ≤ 权益 35%                       |
| `maxCorrelatedGroupPct` | 0.60   | 显式相关性组 ≤ 权益 60%（未配置则不启用）     |
| `maxPositions`          | 8      | 最多同时持有 8 个标的                         |
| `maxDailyLossPct`       | 0.05   | 单日亏损 ≥ 权益 5% 禁止新增买入，允许卖出减仓 |
| `takeProfitPct`         | 0.10   | 单日盈利 ≥ 权益 10% 产生止盈告警              |

## 4. 验证与回滚

- **确定性测试**：新增 7 项纯函数单测（含 Kill Switch 优先级、6 类限额、止损允许卖出、告警不阻断、无依据不臆造相关性）与 3 项真实 D1 集成测试（版本化限额与故障注入零超限、Kill Switch 冻结/防出口回推误解除/恢复、Access 管理端点 200/400）；全仓 **199 用例全绿**（worker 194 + dashboard 5）。
- **生产验证**：迁移 `0013` 执行后，`/api/v1/portfolio/risk` 经 Access 返回 302，`/health` 保持存活，`kill_switch_state` 默认 inactive、账本三表零差异。
- **回滚**：停用 3 个新端点并移除 `submitSimOrder` 中的组合检查调用即可回到 v0.6.0 单笔风控；`0013` 三张新表为非破坏性新增，无需删表即可回滚代码。若需紧急一键停机，调用 `POST /api/v1/portfolio/kill-switch`（`ACTIVATE`）即可，无须回滚部署。
