# v0.8.0 测试报告

- 日期：2026-12-22
- 阶段：v0.8.0 Backtesting
- 环境：本地（vitest 4.1.10 + @cloudflare/vitest-pool-workers 0.21.3 / 真实 D1）

## 执行命令与结果

| 命令                                                                                                                                               | 结果                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm exec vitest run --config tests/vitest.config.mts tests/unit/backtest.test.ts tests/integration/backtest-service.test.ts`（在 `apps/worker`） | 通过：2 文件 / 16 用例（单测 13 + 集成 3）；并行线程 `packages/contracts/src/hardening.ts` 尚未落盘时按原命令报 TS2307，已用等价临时配置（仅对 `./hardening` 加空 stub alias）验证全绿 |
| `pnpm exec prettier --write <本线程文件>`                                                                                                          | 通过（SQL 迁移无 prettier parser，其余 TS/MD 全通过）                                                                                                                                  |
| `pnpm exec tsc --noEmit -p tsconfig.json`（在 `apps/worker`）                                                                                      | 本线程文件 0 错误；仅并行线程未落盘的 `./hardening` 报 TS2307                                                                                                                          |

## 单测覆盖（`tests/unit/backtest.test.ts`）

- B001：周期解析、K 线时间升序整理、时间缺口与样本不足检测。
- B002（防泄漏）：「未来价格暴涨」构造证明第 i 根信号只在第 i+1 根 open 成交，成交价不等于暴涨后的 close；最后一根信号无下一根可成交；`startupCandleCount` 裁剪；同一时刻不重复持仓；现金与仓位守恒。
- B003/B004：复用 v0.5.0 策略评分，REJECT 风险结论禁买；流动性为 0 时 FAILED 不记账；solana AMM 路径手续费与滑点生效。
- B005：胜率、Profit Factor（含无亏损 = null、全亏 = 0）、最大回撤、持仓时间、Calmar、Sharpe/Sortino 与 1/N 等权基线可复现。
- B006：in-sample/out-of-sample 严格不重叠；训练段指标与独立切分运行一致；walk-forward 窗口无泄漏。
- B007：报告覆盖、样本数、版本、指标口径说明与限制披露；对象键不含 Alpha/Beta。

## 集成覆盖（`tests/integration/backtest-service.test.ts`）

- 真实 D1 落库 run/trade/equity/report，读取与纯函数引擎返回一致。
- 同输入两次运行结果完全一致（runId、metrics、trades、equityCurve、report JSON 均相同）。
- 无历史数据时产出可审计的覆盖报告，不伪造交易。

## 未覆盖 / 遗留

- 未做真实 API 联网历史 K 线回填；历史数据依赖 D1 `ohlcv_candle` 已有记录。
- 未做长回测拆批 + `waitUntil` 的大区间压测（Workers CPU 时限内的超大区间需后续拆批）。
- 端点注册与全仓回归已由主线程完成：`pnpm format:check`、`pnpm -r --if-present typecheck`、`pnpm test`（worker 19 文件 / 133 用例 + dashboard 1 文件 / 5 用例全绿）、`pnpm schema`（16 路径）、`pnpm build:dashboard`、本地 D1 8 段迁移与 curl 冒烟（`GET /api/v1/backtests` → 200 `[]`）全部通过。
- 未做联网历史 K 线回填与长回测拆批压测（见 `KNOWN_ISSUES.md`）。
