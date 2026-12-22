# v0.6.0 测试报告

- 日期：2026-12-22
- 环境：本地（Node 22 / pnpm 10.33.0 / wrangler 4.136.1）
- 阶段：v0.6.0 Paper Trading

## 执行命令与结果

| 命令                                          | 结果                                             |
| --------------------------------------------- | ------------------------------------------------ |
| `pnpm -r --if-present typecheck`              | 通过（0 错误）                                   |
| `pnpm format:check`                           | 通过                                             |
| `wrangler deploy --dry-run`                   | 通过                                             |
| `vitest run --config tests/vitest.config.mts` | 15 文件 / 95 用例全部通过                        |
| `pnpm schema`                                 | 通过，OpenAPI 3.1 导出成功                       |
| `wrangler d1 migrations apply DB --local`     | 通过，`0006_paper_trading.sql` 12 条命令执行成功 |

## 测试覆盖

- 单元（13）：SIM_ONLY 守卫（真实交易意图恒定阻断、模拟能力放行）、订单状态机合法/非法转换、CEX 盘口穿价逐档（BUY/SELL/部分成交/无流动性）、AMM 滑点与 10% 流动性上限、止损/止盈/超时/仓位限制。
- 集成（真实 D1，5 项）：
  - 买入：现金/流水/仓位/审计一致，对账 `cash == ledgerSum`。
  - 幂等：同 client_order_id 不重复记账，仅 2 条流水（TRADE_DEBIT + FEE）。
  - 卖出：实现盈亏 100，现金与账本对账一致，仓位归零。
  - 现金不足：拒绝且不建立订单。
  - AMM 撮合：滑点方向正确，对账一致。
- 回归：v0.1.0–v0.5.0 全部测试保持通过。

## 测试驱动修复

- 对账一致性：移除了未配对的 UNLOCK 流水（锁余额为内存瞬态，DB locked_cash 归 0）与重复的 REALIZED_PNL 流水（盈亏已含在卖出所得中），确保 `cash == ledgerSum`。
- 校验顺序：将现金充足性（BudgetChecker）前置到风控之前，资金不足返回 `INSUFFICIENT_CASH` 而非 `POSITION_LIMIT`。

## 未覆盖 / 遗留

- 未接入真实行情做联网撮合冒烟；以注入式订单簿/报价验证撮合逻辑。
- SELL 未校验实际持仓是否充足（KNOWN_ISSUES K03），当前以现金/仓位限制风控近似。
- 重放工具为审计序列读取（replayAudit），不重放资金副作用（设计如此）。
