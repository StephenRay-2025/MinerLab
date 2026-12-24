# GitHub Actions 出口可达性探测（策略 C 前提）

- 日期：2026-12-23
- 目的：验证 GitHub Actions runner 出口 IP 能否访问被 Cloudflare 边缘封锁的上游 API，以决定是否实施 ADR-0009 的「Actions 采集 + HMAC 回推」策略 C。
- 状态：**待项目所有者在自己的 GitHub 仓库执行**（本次自动化受限于 GitHub 集成权限，见下）。

## 为什么本次未能自动实测

- 本地无 `gh` CLI、无 `GITHUB_TOKEN`，无法触发 GitHub Actions。
- GitHub MCP 集成调用 `POST /user/repos` 返回 `403 Resource not accessible by integration`，无法创建临时私有探测仓库。
- 因此不在用户的现有个人仓库（`Auto-Pyramids`、`Portfolio`）写入临时工作流，避免未经授权的外部写操作。

## 一键探测步骤

在任何你有写权限的 GitHub 仓库（可新建临时私有仓库）创建 `.github/workflows/egress-probe.yml`，提交后到 Actions 页手动运行 `Egress probe`，查看日志：

```yaml
name: Egress probe
on: workflow_dispatch
jobs:
  probe:
    runs-on: ubuntu-latest
    steps:
      - name: Probe upstream APIs
        run: |
          node - <<'NODE'
          const cases = [
            ["binance", "https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT"],
            ["bitget", "https://api.bitget.com/api/v2/spot/market/tickers?symbol=BTCUSDT"],
            ["dex_screener", "https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112"],
            ["geckoterminal", "https://api.geckoterminal.com/api/v2/networks/solana/pools?sort=h24_volume_usd_desc&page=1"],
            ["solana_rpc", "https://api.mainnet-beta.solana.com", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTokenSupply",
                params: ["So11111111111111111111111111111111111111112"] })
            }]
          ];
          (async () => {
            for (const [name, url, init] of cases) {
              try {
                const r = await fetch(url, init);
                const t = await r.text();
                console.log(`${name.padEnd(16)} ${r.status} ${t.slice(0, 120).replace(/\n/g, " ")}`);
              } catch (err) {
                console.log(`${name.padEnd(16)} FETCH_ERROR ${err.message}`);
              }
            }
          })();
          NODE
```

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
