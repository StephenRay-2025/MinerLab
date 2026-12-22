# v0.3.0 测试报告

- 日期：2026-12-22
- 环境：本地（Node 22 / pnpm 10.33.0 / wrangler 4.136.1）
- 阶段：v0.3.0 Discovery

## 执行命令与结果

| 命令                                          | 结果                                         |
| --------------------------------------------- | -------------------------------------------- |
| `pnpm -r --if-present typecheck`              | 通过（0 错误）                               |
| `pnpm format:check`                           | 通过                                         |
| `wrangler deploy --dry-run`                   | 通过（三条 cron 已注册）                     |
| `vitest run --config tests/vitest.config.mts` | 9 文件 / 47 用例全部通过                     |
| `pnpm schema`                                 | 通过，OpenAPI 3.1 导出成功                   |
| `wrangler d1 migrations apply DB --local`     | 通过，`0003_discovery.sql` 13 条命令执行成功 |

## 测试覆盖

- 单元（9）：CEX 现货过滤（USDT/杠杆/锚定）、Binance/Bitget 解析、GeckoTerminal/DEX Screener 解析与 programId 映射、base58 mint 解析往返、稳定 ID、主池选择。
- 集成（真实 Worker + 隔离 D1，5 项）：
  - 重复候选去重不产生重复实体；生命周期事件 DISCOVERED 落库。
  - 一币多池关联且流动性最高的池标记为主池。
  - 游标只前进（回退被拒绝）、可断点续跑。
  - Reaper 将低流动性池置 INACTIVE 并写生命周期事件。
  - provenance=backfill 正确持久化。
- 回归：v0.1.0/v0.2.0 全部测试（API 信封、CORS、Cron、行情采集 33 项）保持通过。

## 未覆盖 / 遗留

- 未对真实链上/聚合 API 做联网冒烟；以注入式 fetch + 真实响应形状 mock 验证解析与错误路径。
- Raydium/Pump.fun 账户深度解析（交易池储备、流动性）仅做基础 mint 发现，完整解析留待可行性 spike（KNOWN_ISSUES K03）。
- `getProgramAccounts` 在公共 RPC 上常有 dataSize 限制，实际返回规模依赖服务商策略。
