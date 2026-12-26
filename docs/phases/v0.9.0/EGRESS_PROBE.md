# GitHub Actions 出口可达性探测（策略 C 前提）

- 日期：2026-12-23（初稿）、2026-12-26（实测回填）
- 目的：验证 GitHub Actions runner 出口 IP 能否访问被 Cloudflare 边缘封锁的上游 API，以决定是否实施 ADR-0009 的「Actions 采集 + HMAC 回推」策略 C。
- 状态：**已在 `StephenRay-2025/MinerLab` 的 GitHub Actions 实测完成**（`Scheduler` / `egress-probe`，run `51893680131`，2026-12-26 03:59 UTC，结论 success）；探测仍内建为 `.github/workflows/scheduler.yml` 的手动触发项，可随时复测。
- 接入路径：**先新建公开项目 `MinerLab`（Actions 免费额度友好、无需私有仓库分钟数计费），再把自有 GitHub 仓库接入并配置 Worker 同步的 Secrets / Variables，然后在该仓库运行 `egress-probe`**。本地代码与 Tags 已推送至 `https://github.com/StephenRay-2025/MinerLab`，工作流无需改动。
- 策略 C 已落地（ADR-0010）：运行时通过 `kind="ticker"` / `kind="failure"` 回推如实反映各源状态；本次探测确认策略 C **部分成立**。

## 历史阻塞与解决（2026-12-23 → 2026-12-26）

- 2026-12-23：本地无 `gh` CLI / `GITHUB_TOKEN`，GitHub MCP 集成 `POST /user/repos` 返回 `403 Resource not accessible by integration`，无法代建仓库或触发 Actions；因此不在用户的现有个人仓库（`Auto-Pyramids`、`Portfolio`）写入临时工作流。
- 2026-12-26：所有者手动新建公开仓库 `StephenRay-2025/MinerLab`；本地 Git 凭据具备 `gist, repo, workflow` 权限，完成 `remote add`、代码与 v0.2.0–v0.9.0 Tags 推送，并通过 GitHub REST API 触发 `workflow_dispatch(task=egress-probe)` 取得实测结果。

## 一键探测步骤（已内建）

在接入了 `.github/workflows/scheduler.yml` 的仓库中，到 Actions 页选择 `Scheduler` → `Run workflow` → `task = egress-probe`，即可运行 `pnpm --filter @memelab/worker egress:probe`。该脚本复用与生产采集完全相同的 Provider 解析逻辑与 `EGRESS_COLLECTION_TARGETS`，串行输出每个源的状态码与耗时，不回推、不写库。

若要在未接入调度工作流的临时仓库单独探测，可新建 `.github/workflows/egress-probe.yml` 并用 `on: workflow_dispatch` 运行 `pnpm --filter @memelab/worker egress:probe`。

## 判读标准

| Actions 出口结果                     | 结论                                       | 后续动作                                                                 |
| ------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------ |
| Binance / Bitget / Solana RPC 均 200 | 策略 C 成立：封锁仅针对 Cloudflare 出口 IP | 实施「Actions 采集 + HMAC 回推摄入端点」，恢复全源实时采集（零新增成本） |
| 仅部分源 200                         | 策略 C 部分成立                            | 仅把 200 的源迁到 Actions 采集；其余保持 `down` 或继续策略 A/B           |
| 全部 403 / 429                       | 策略 C 不成立：上游封锁云厂商 IP 段        | 转策略 A + B：收敛到 DEX Screener、扫描 CF 友好公开源，其余如实标 `down` |

## 对照基线（已实测）

| 出口            | Binance                                                       | Bitget                    | DEX Screener    | GeckoTerminal                             | Solana 公共 RPC       |
| --------------- | ------------------------------------------------------------- | ------------------------- | --------------- | ----------------------------------------- | --------------------- |
| 本地经代理      | 200                                                           | 200                       | 200             | —                                         | —                     |
| Cloudflare 边缘 | 403                                                           | 403                       | 200（串行 5/5） | 429                                       | 403                   |
| GitHub Actions  | 403（EXCHANGE_NOT_AVAILABLE，BTC/USDT 716ms；ETH/USDT 662ms） | **200**（BTC/USDT 369ms） | 未纳入出口目标  | 403（EXCHANGE_NOT_AVAILABLE，SOL 1776ms） | **200**（WSOL 128ms） |

### 实测结论（2026-12-26，run `51893680131`）

`egress collector done: ok=2 failed=3 probe=true`：

- **恢复**：`bitget/BTC/USDT` 200、`solana_rpc/WSOL` 200 —— 证明封锁主要针对 Cloudflare 边缘出口 IP，Actions 出口可恢复这两类源。
- **仍不可用**：`binance` 两个交易对与 `geckoterminal` 返回 `EXCHANGE_NOT_AVAILABLE`（Binance 在 Actions 出口同样受限；GeckoTerminal 免费额度仍不满足）。
- **判读**：对应「仅部分源 200 → 策略 C 部分成立」。当前 `EGRESS_COLLECTION_TARGETS` 保留全 5 个目标并通过 `kind="failure"` 如实标 `down`，不伪造健康状态；若需减少无效调用，可把 3 个仍失败的目标从清单收敛掉，或按判读标准转策略 D（付费 API，需另开 ADR）。
- **下一步**：在生产 Worker 配置 `TRIGGER_SECRET`，在 MinerLab 仓库配置 `Secrets.MEMELAB_TRIGGER_SECRET` 与 `Variables.MEMELAB_WORKER_URL`，然后运行 `market` 任务验证 `egress:collect` + 签名回推链路。
