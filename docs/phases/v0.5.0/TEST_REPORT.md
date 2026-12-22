# v0.5.0 测试报告

- 日期：2026-12-22
- 环境：本地（Node 22 / pnpm 10.33.0 / wrangler 4.136.1）
- 阶段：v0.5.0 Scoring & Signals

## 执行命令与结果

| 命令                                          | 结果                                       |
| --------------------------------------------- | ------------------------------------------ |
| `pnpm -r --if-present typecheck`              | 通过（0 错误）                             |
| `pnpm format:check`                           | 通过                                       |
| `wrangler deploy --dry-run`                   | 通过（五条 cron 已注册）                   |
| `vitest run --config tests/vitest.config.mts` | 13 文件 / 77 用例全部通过                  |
| `pnpm schema`                                 | 通过，OpenAPI 3.1 导出成功                 |
| `wrangler d1 migrations apply DB --local`     | 通过，`0005_signals.sql` 12 条命令执行成功 |

## 测试覆盖

- 单元（11）：CEX/Solana 特征适配、riskVerdict 安全度映射、指标归一化、Ring Score 可复现、每分量有解释、Confidence 边界与「非上涨概率」声明、稀疏证据降低置信、三阶段接口（indicators/entry/exit）、REJECT 无买入信号。
- 集成（真实 D1，5 项）：
  - 快照/评分/信号/影子表现落库，可按 signal id 追溯快照与评分（含 strategy_version）。
  - REJECT 标的不产生任何信号，并记录 risk_gate 拒绝原因。
  - 去重：同 token+版本 BUY 信号仅插入一次。
  - confirm 闸门拒绝不产生信号，记录 confirm 原因。
  - 相同输入+版本产生相同 ring score 与 confidence。
- 回归：v0.1.0–v0.4.0 全部测试保持通过。

## 测试驱动修复

- REJECT 标的原实现仅拦截 BUY，仍可能产出 SELL 信号；集成测试暴露后修正为「REJECT 标的禁止产生任何买卖信号」，符合保守红线。

## 未覆盖 / 遗留

- 未对真实行情做联网冒烟；以注入式 ticker + mock 验证策略链路。
- `price_after`（信号后续表现）当前留 null，由 v0.8.0 回测回填（影子运行设计如此）。
- 权重为人工配置，无自动调参（ADR-0004 明确否决 FreqAI/Optuna）。
