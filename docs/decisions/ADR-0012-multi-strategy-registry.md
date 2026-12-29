# ADR-0012: G2 多策略注册表与跨资产标准化回测

- **状态**：已接受（Accepted）
- **日期**：2026-12-29
- **影响阶段**：AlphaEngine G2（#81 / #82），依赖 ADR-0011 的 G1 多资产数据层
- **决策者**：项目所有者（2026-12-29 要求「继续 #81 策略注册表先出框架；然后跑 #82 跨资产标准化回测」）
- **相关 ADR**：ADR-0004（Ring Score 与影子信号）、ADR-0007（严格 shift(1) 回测）、ADR-0011（多资产契约）

## 1. 上下文（Context）

G1 已通过（4 类资产各 ≥2 healthy 源、10 healthy 源）。现有回测引擎（ADR-0007）为严格 `shift(1)` 纯函数，但决策源硬编码为 `reconstructDecision`（Ring Score）；策略与参数散落在 `signal-service.ts`，无法支撑「多策略跨资产可解释、可复现」的目标。

## 2. 决策（Decision）

1. **策略注册表契约**：`packages/contracts/src/strategy.ts` 定义 `strategyIdSchema`（`ring_score`、`momentum_breakout`、`mean_reversion`）、`strategyDescriptorSchema`（版本、适用资产类别、参数、解释字段、确定性标记）、`strategyDecisionSchema`（动作、置信度、可解释因子）与跨资产成本/回测报告契约。
2. **纯函数策略框架**：`apps/worker/src/strategy/registry.ts` 提供 3 个确定性策略，仅读取 `candles[0..index]`，无随机数与 I/O；风险 `REJECT` 一律禁止 BUY；`registrySignature()` 与 `runStrategiesParallel()` 支撑并行影子运行与可复现性校验。
3. **引擎最小扩展**：`BacktestEngineOptions.strategyDecision` 可选注入注册表策略；未注入时完全沿用 ADR-0004/0007 原口径，旧测试与生产语义零破坏。严格 `shift(1)`、费用、滑点、覆盖分析与基线对比保持统一。
4. **资产类别成本模型**：`apps/worker/src/backtest/cross-asset.ts` 为四类资产显式声明 taker/maker 费率、滑点、合约乘数、保证金率、强平缓冲与假设披露；`runCrossAssetSuite()` 对每组配置执行两次并比对 `reportHash`，同时执行 70/30 时间切分与 3 段滚动验证（`noLeakage`）。
5. **真实数据执行入口**：`apps/worker/scripts/cross-asset-backtest.ts` + `.github/workflows/cross-asset-backtest.yml`（手动触发），按 Actions 出口可达性顺序回退拉取四类资产公共历史日线，对齐共同窗口后输出标准化 JSON 报告；无密钥、无真实下单。

## 3. 变更原因（Rationale）

- 复用已验证的 ADR-0007 引擎与 ADR-0004 特征/Ring Score 实现，避免另建一套可能引入未来函数的回测逻辑。
- 决策与解释分离，使每个策略的进出场依据可审计；确定性签名与双次哈希让「同输入同版本同结果」可机器验证。
- 显式成本模型与限制披露防止把模型假设误读为实盘绩效，符合 `AlphaEngine/CHARTER.md` §2 第 3 条红线。

## 4. 后果（Consequences）

### 正面

- 3 种策略 × 4 类资产的标准化回测可一键重复执行，固定口径指标与无泄漏验证完整留痕。
- G2 框架与 G1 数据层解耦，后续新增策略只需实现 `Strategy` 接口并注册，不修改引擎。

### 负面 / 代价

- 当前真实日线样本窗口仅 89 根、每组 0–1 笔成交，**统计功效不足，不构成策略上线或绩效证据**；策略参数优化与更长周期/多周期验证仍属后续工作。
- 期权回测未模拟希腊值、到期归零与波动率曲面；合约未模拟资金费率。上述限制已逐项写入报告 `limitations`。

## 5. 回滚方案

删除 `strategyDecision` 注入即可回到 ADR-0007 原 Ring Score 口径；新增契约、注册表与脚本均为纯增量文件，不改写历史回测数据与生产 D1 表结构。`SIM_ONLY` 守卫与真实交易能力黑名单未变动。
