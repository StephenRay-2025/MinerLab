# v0.4.0 测试报告

- 日期：2026-12-22
- 环境：本地（Node 22 / pnpm 10.33.0 / wrangler 4.136.1）
- 阶段：v0.4.0 Risk Engine

## 执行命令与结果

| 命令                                          | 结果                                          |
| --------------------------------------------- | --------------------------------------------- |
| `pnpm -r --if-present typecheck`              | 通过（0 错误）                                |
| `pnpm format:check`                           | 通过                                          |
| `wrangler deploy --dry-run`                   | 通过（四条 cron 已注册）                      |
| `vitest run --config tests/vitest.config.mts` | 11 文件 / 61 用例全部通过                     |
| `pnpm schema`                                 | 通过，OpenAPI 3.1 导出成功                    |
| `wrangler d1 migrations apply DB --local`     | 通过，`0004_risk_engine.sql` 9 条命令执行成功 |

## 测试覆盖

- 单元（10）：verdict 排序、硬拒绝覆盖综合分、缺失数据不 PASS、LP 锁 not_checked、评分可复现、CEX 状态硬拒绝、自定义规则版本与禁用规则、Solana/CEX 解析、源不可用时零观测。
- 集成（真实 D1，4 项）：
  - 默认规则幂等加载与按 effective_at 版本切换。
  - 评估+证据+not_checked 落库，可按 evaluation id 追溯（evidence.source/explanation 齐全）。
  - 全缺失观测的评估 verdict 不为 PASS，且持久化后仍不为 PASS。
  - 硬拒绝（Mint/Freeze Authority 活跃）持久化后 verdict=REJECT。
- 回归：v0.1.0–v0.3.0 全部测试（API 信封、CORS、Cron、行情采集、发现）保持通过。

## 未覆盖 / 遗留

- 未对真实链上/交易所 API 做联网冒烟；以注入式 fetch + 真实响应形状 mock 验证解析与错误路径。
- Solana 持仓集中度用 getTokenLargestAccounts 的 Top10 近似，未做全量持有人图分析（KNOWN_ISSUES K03）。
- LP 锁状态为 not_checked（数据源不可用），如实披露，不推断安全。
