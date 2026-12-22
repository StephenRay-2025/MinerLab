# v0.4.0 验收清单

- 阶段：v0.4.0 Risk Engine
- 状态：已验收（项目所有者确认）
- 依据：`ROADMAP.md` v0.4.0 完成定义、`ADR-0003`、`PLAN.md` 第 7 节
- 验收日期：2026-12-22

## 验收项

### 规则与版本

- [x] `rules` / `rule_sets` 数据表化，按 version 与 effective_at 加载生效版本。
- [x] 支持版本切换（新版本到生效时间后接管，旧评估保留 rule_version 不被误读）。
- [x] 规则有描述、来源、severity、points、threshold，可独立发布与回滚。

### 风险结论与证据

- [x] Solana 风险项（Mint/Freeze Authority、Supply、Top10 集中度、流动性）与 CEX 风险项（交易状态、价差、成交量、波动、深度）可采集。
- [x] 统一输出 PASS/WARNING/REJECT/UNKNOWN；结果可解释、可追溯（逐条 evidence 含 observed/source/explanation）。
- [x] 硬性拒绝（Authority 活跃、CEX 非 TRADING）一票否决，覆盖综合分。
- [x] 数据缺失/检测异常不会被标记为 PASS；not_checked 如实披露（LP 锁）。

### 工程与文档

- [x] typecheck / format / dry-run / Vitest（61 项）全绿。
- [x] `0004_risk_engine.sql` 迁移可执行且本地 D1 表齐全。
- [x] CHANGELOG、TEST_REPORT、KNOWN_ISSUES 已填写。
- [x] 项目所有者确认本阶段验收结论（2026-12-22）。
- [x] 创建 Git Tag `v0.4.0`（验收通过后）。

## 结论

实现层已满足 ROADMAP v0.4.0 完成定义与 ADR-0003 决策。项目所有者已于 2026-12-22 确认验收，并创建 Git Tag `v0.4.0`。已知问题以验收清单形式随版本接受，均不阻塞本阶段完成。
