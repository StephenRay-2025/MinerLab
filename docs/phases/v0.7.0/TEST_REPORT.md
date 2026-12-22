# v0.7.0 测试报告

- 日期：2026-12-22
- 环境：本地（Node 22 / pnpm 10.33.0 / wrangler 4.136.1 / Vite 6.3.5）
- 阶段：v0.7.0 Dashboard

## 执行命令与结果

| 命令                             | 结果                                                       |
| -------------------------------- | ---------------------------------------------------------- |
| `pnpm install`                   | 通过（Dashboard 依赖 + @hey-api/openapi-ts 0.99）          |
| `pnpm format:check`              | 通过                                                       |
| `pnpm -r --if-present typecheck` | 通过（worker + dashboard 均 0 错误）                       |
| `pnpm test`                      | worker 15 文件/95 用例 + dashboard 1 文件/5 用例，全部通过 |
| `pnpm build:dashboard`           | 通过（Vite build 成功，192 KB JS / 62 KB gzip）            |
| `pnpm generate:api`              | 通过，由 openapi.json 生成 12 端点 SDK 与类型              |
| `pnpm schema`                    | 通过，OpenAPI 3.1 含 12 路径                               |

## 启动冒烟（真实 Worker）

启动 `wrangler dev --port 8791` 后 curl 12 个端点均返回 200 且信封正确：

| 端点                                                 | 结果                                |
| ---------------------------------------------------- | ----------------------------------- |
| /api/v1/overview                                     | 200，返回真实计数（当前本地库为 0） |
| /api/v1/markets/tickers                              | 200，`data: []`（空态，不伪造）     |
| /api/v1/tokens / signals / trades / risk/evaluations | 200，`data: []`                     |
| /api/v1/portfolio                                    | 200，`data: null`（无账户，不伪造） |
| /api/v1/system/info / status / sources               | 200，真实系统信息                   |
| /health                                              | 200                                 |

空端点返回空数组/null 是正确行为：本地 D1 未跑采集 Cron，Dashboard 将显示「尚未接入」空状态。

## 测试覆盖

- 前端单测（5）：成功信封解包、错误信封抛 ApiError（稳定码+requestId）、5xx 可读文案不泄露内部信息、仅 5xx 重试、离线提示。
- 回归：worker 全部 95 项测试保持通过。

## 未覆盖 / 遗留

- 未对 Dashboard 做浏览器端到端截图测试（无真实生产域名/Access 环境）；以真实 Worker curl 冒烟 + 前端构建 + 单测覆盖。
- 生产 CORS 与 Access 依赖生产域名确认（该决策在 v0.1.0 仍待确认），当前为本地配置。
- Settings 页面当前只读展示访问保护状态，无可变业务参数（本阶段范围）。
