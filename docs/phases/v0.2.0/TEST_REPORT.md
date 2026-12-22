# v0.2.0 测试报告

- 日期：2026-12-22
- 环境：本地（Node 22 / pnpm 10.33.0 / wrangler 4.136.1）
- 阶段：v0.2.0 Market Data

## 执行命令与结果

| 命令                                          | 结果                                              |
| --------------------------------------------- | ------------------------------------------------- |
| `pnpm install`                                | 通过（`@memelab/contracts` workspace 包链接成功） |
| `pnpm -r --if-present typecheck`              | 通过（0 错误）                                    |
| `pnpm format:check`                           | 通过                                              |
| `wrangler deploy --dry-run`                   | 通过（两条 cron 已注册）                          |
| `vitest run --config tests/vitest.config.mts` | 7 文件 / 33 用例全部通过                          |
| `pnpm schema`                                 | 通过，OpenAPI 3.1 导出成功                        |
| `wrangler d1 migrations apply DB --local`     | 通过，`0002_market_data.sql` 12 条命令执行成功    |

## 测试覆盖

- 单元（12）：symbol 归一化（6 种格式）、质量判定、ticker schema 校验、5 个 Provider 解析、原始响应脱敏（密钥 REDACTED、截断、循环引用）、限流预算与窗口重置、429 快速失败、5xx 重试上限、超时重试。
- 集成（真实 Worker + 隔离 D1）：
  - 有效 ticker 落库 + 调用日志 + source_status 升级为 healthy（4 项 market-collector 测试）。
  - 源失败被隔离并标记 down、不伪造数据；invalid-quality 不落库；单源失败不影响其他源。
  - 保留 v0.1.0 的 API 信封、CORS、404、Cron 健康巡检测试（全部通过）。

## 未覆盖 / 遗留

- 未对真实外部 API 发起联网冒烟（受免费额度与网络环境影响）；Provider 以注入式 fetch + 真实响应形状的 mock 验证解析与错误路径。
- `RateLimiter` 状态为单次执行内注入，未跨 Cron 持久化到 KV/D1（属 ADR-0001 允许的简化；精确限流留待 v0.9.0 评估 Durable Object）。
- DEX Screener / GeckoTerminal / Solana RPC 仅实现 ticker 能力，其余方法按能力声明抛 NotSupported。
