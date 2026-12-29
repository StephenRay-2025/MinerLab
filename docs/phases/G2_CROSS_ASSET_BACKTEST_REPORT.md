# G2 跨资产标准化回测报告（#81 / #82 实测）

- 日期：2026-12-29
- 依据：ADR-0012、`docs/phases/G2_CROSS_ASSET_BACKTEST_REPORT.json`
- 执行：GitHub Actions `Cross-Asset Backtest` run `52495276675`（success）
- 代码：提交 `5c3d6dd`、`5bd03bd`；全仓 **186 用例全绿**（worker 181 + dashboard 5）
- 引擎版本：`0.8.0`；注册表签名：`strat-fa46b0e3`；双次哈希一致：`true`

## 1. 样本与口径

- 四类资产真实公共日线，对齐共同窗口 **2026-10-01 ～ 2026-12-28（89 根日线）**：`gateio` ETH/USDT、`bitget_futures` BTC/USDT、`twelve_data` AAPL、`deribit` BTC-26MAR27-40000-C。
- 首轮使用 Binance 现货遭 Actions 出口 HTTP 451，已改为按出口可达性顺序回退（Gate.io 优先）。
- 严格 `shift(1)`：第 i 根信号仅在第 i+1 根 open 成交；前 25 根 startup 不产生信号与成交；每组执行两次并比对 `reportHash`；70/30 时间切分 + 3 段滚动验证 `noLeakage=true`。
- 固定指标口径：总收益率、胜率、Profit Factor、最大回撤、夏普/索提诺/卡尔玛、交易数与 1/N 基线；明确不含 Alpha/Beta。

## 2. 12 组标准化结果（初始资金 ¥10,000 等价计价单位；收益/回撤为百分点）

| 资产类别    | 源 / 标的                     | 策略              | 成交数 | 总收益% | 基线收益% | 超额% | 最大回撤% | 胜率 | Sharpe | 无泄漏 | 报告哈希 |
| ----------- | ----------------------------- | ----------------- | ------ | ------- | --------- | ----- | --------- | ---- | ------ | ------ | -------- |
| crypto_spot | gateio / ETH/USDT             | ring_score        | 1      | -6.48   | -41.37    | 34.89 | 9.34      | 0.0% | -2.960 | true   | 808ab7cf |
| crypto_spot | gateio / ETH/USDT             | momentum_breakout | 0      | 0.00    | -41.37    | 41.37 | 0.00      | 0.0% | 0.000  | true   | 9cd252b2 |
| crypto_spot | gateio / ETH/USDT             | mean_reversion    | 1      | -6.48   | -41.37    | 34.89 | 9.34      | 0.0% | -2.960 | true   | f9c20837 |
| crypto_perp | bitget_futures / BTC/USDT     | ring_score        | 1      | -7.96   | -42.32    | 34.36 | 9.78      | 0.0% | -3.600 | true   | 49090a02 |
| crypto_perp | bitget_futures / BTC/USDT     | momentum_breakout | 0      | 0.00    | -42.32    | 42.32 | 0.00      | 0.0% | 0.000  | true   | 80eab572 |
| crypto_perp | bitget_futures / BTC/USDT     | mean_reversion    | 1      | -7.50   | -42.32    | 34.81 | 9.73      | 0.0% | -3.356 | true   | ea0da46f |
| equity      | twelve_data / AAPL            | ring_score        | 1      | 0.28    | 4.17      | -3.89 | 1.87      | 0.0% | 0.471  | true   | 1f593112 |
| equity      | twelve_data / AAPL            | momentum_breakout | 0      | 0.00    | 4.17      | -4.17 | 0.00      | 0.0% | 0.000  | true   | f8801998 |
| equity      | twelve_data / AAPL            | mean_reversion    | 1      | 0.12    | 4.17      | -4.05 | 0.88      | 0.0% | 0.380  | true   | 2127c342 |
| derivative  | deribit / BTC-26MAR27-40000-C | ring_score        | 1      | -0.02   | -52.48    | 52.47 | 0.03      | 0.0% | -1.223 | true   | d692b219 |
| derivative  | deribit / BTC-26MAR27-40000-C | momentum_breakout | 0      | 0.00    | -52.48    | 52.48 | 0.00      | 0.0% | 0.000  | true   | b3888fd2 |
| derivative  | deribit / BTC-26MAR27-40000-C | mean_reversion    | 1      | -0.02   | -52.48    | 52.46 | 0.03      | 0.0% | -1.475 | true   | e133d778 |

## 3. 判定与限制披露

- **框架与可复现性通过**：3 策略 × 4 类资产全部生成固定口径报告，12/12 `noLeakage=true`，12/12 双次哈希一致，0 未来函数迹象。
- **统计功效不足，不得用于策略上线**：89 根日线窗口内每组仅 0–1 笔成交，`momentum_breakout` 在四类中均为 0 笔；收益数字仅验证管道端到端打通，不构成绩效或收益证据。
- **成本与模型假设**：现货 taker 0.10%/滑点 0.05%；合约 taker 0.06%/滑点 0.03%/保证金率 10%（未计资金费率）；股票 taker 0.05%/滑点 0.02%（T+1 开盘、未计税费）；期权 taker 0.03%/滑点 0.10%（未模拟希腊值、到期归零与波动率曲面）。逐项披露见 JSON 报告 `limitations`。
- **红线未受影响**：纯历史模拟，无密钥、无真实交易，`SIM_ONLY` 守卫未改动。

## 4. 后续门槛

按 `AlphaEngine/CHARTER.md` §3，G2 DoD 的「同输入同输出、固定指标口径、跨资产可重复报告」已满足；策略参数优化与更长周期/多周期样本验证列入下一轮工作，未通过前不得进入 G3 实盘权限讨论。
