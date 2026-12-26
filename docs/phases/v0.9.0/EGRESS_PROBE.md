# GitHub Actions 出口可达性探测（策略 C 前提）

- 日期：2026-12-23
- 目的：验证 GitHub Actions runner 出口 IP 能否访问被 Cloudflare 边缘封锁的上游 API，以决定是否实施 ADR-0009 的「Actions 采集 + HMAC 回推」策略 C。
- 状态：**已内建为 `.github/workflows/scheduler.yml` 的 `egress-probe` 手动触发项**，可在 Actions 页随时运行；因 GitHub 连接器为只读集成、本地无 `gh` CLI / token，自动化未能代跑，须由所有者在自有 GitHub 仓库触发一次。
- 推荐接入路径：**先新建公开项目 `MinerLab`（Actions 免费额度友好、无需私有仓库分钟数计费），再把自有 GitHub 仓库接入并配置 Worker 同步的 Secrets / Variables，然后在该仓库运行 `egress-probe`**。本地代码与 Tags 可直接推送到该仓库，工作流无需改动。
- 策略 C 已落地（ADR-0010）：即使不预先探测，运行时也会通过 `kind="ticker"` / `kind="failure"` 回推如实反映各源状态；`egress-probe` 用于确认是否值得继续保留采集或转策略 D。

## 为什么本次未能自动实测

- 本地无 `gh` CLI、无 `GITHUB_TOKEN`，无法触发 GitHub Actions。
- GitHub MCP 集成调用 `POST /user/repos` 返回 `403 Resource not accessible by integration`（2026-12-23 探测私有仓库、2026-12-26 复测公开仓库 `MinerLab` 均 403），该连接器仅有只读权限，无法代建仓库或推送文件。
- 因此不在用户的现有个人仓库（`Auto-Pyramids`、`Portfolio`）写入临时工作流，避免未经授权的外部写操作；改为由所有者新建公开仓库 `MinerLab` 后接入自有仓库配置。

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

| 出口            | Binance | Bitget | DEX Screener    | GeckoTerminal | Solana 公共 RPC |
| --------------- | ------- | ------ | --------------- | ------------- | --------------- |
| 本地经代理      | 200     | 200    | 200             | —             | —               |
| Cloudflare 边缘 | 403     | 403    | 200（串行 5/5） | 429           | 403             |
| GitHub Actions  | 待测    | 待测   | 待测            | 待测          | 待测            |

探测完成后把结果填回本文件与 `BETA_PREFLIGHT.md` 第 9 节，再决定落地策略。
