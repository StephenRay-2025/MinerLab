# v0.1.0 测试报告

- 日期：2026-12-21
- 环境：本地（Node 22 / pnpm 10.33.0 / wrangler 4.136.1）
- 阶段：Foundation Worker 骨架

## 执行命令与结果

| 命令                                          | 结果                                                                   |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm install`                                | 通过（esbuild/workerd 构建脚本已在 `pnpm.onlyBuiltDependencies` 允许） |
| `pnpm cf-typegen`                             | 通过，生成 `worker-configuration.d.ts`                                 |
| `pnpm format:check`                           | 通过（生成文件与冻结文档在 `.prettierignore` 中排除）                  |
| `pnpm -r --if-present typecheck`              | 通过（0 错误）                                                         |
| `wrangler deploy --dry-run --env=""`          | 通过，4 个 Vars + DB 绑定正确                                          |
| `vitest run --config tests/vitest.config.mts` | 4 文件 / 15 用例全部通过                                               |
| `pnpm schema`                                 | 通过，导出 OpenAPI 3.1，`/health` + 3 个 `/api/v1/*` 路径              |

## 测试覆盖

- 单元测试：环境配置校验（3）、Zod Model serializer（2）。
- 集成测试（真实 Workers + 隔离 D1）：
  - API 统一信封、request ID 生成与透传、CORS 允许/拒绝来源、未知路由 404（8）。
  - `/system/status` 反映真实 D1 状态、`/sources` 初始为 `not_configured`。
  - Cron 写入 `job_runs`（追加不覆盖）、D1 故障时脱敏记录（2）。

## 未覆盖 / 遗留

- 生产环境 Access 断言行为仅在代码层实现，未做真实 Cloudflare Access 集成验证（需部署后验证）。
- Dashboard 壳层与类型化客户端属 F009/F010，本阶段未搭建。
- 生产部署、远程迁移与真实 D1 database_id 配置待部署阶段执行。
