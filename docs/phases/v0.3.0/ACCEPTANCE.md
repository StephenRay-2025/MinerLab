# v0.3.0 验收清单

- 阶段：v0.3.0 Discovery
- 状态：已验收（项目所有者确认）
- 依据：`ROADMAP.md` v0.3.0 完成定义、`ADR-0002`、`PLAN.md` 第 7 节
- 验收日期：2026-12-22

## 验收项

### 发现与建模

- [x] CEX USDT 现货交易对发现与过滤（杠杆/锚定/非 USDT 排除）有单测。
- [x] Solana Token/Pool 双路径发现（链上 getProgramAccounts 过滤切片 + GeckoTerminal/DEX Screener）。
- [x] Token 与 Pool 分别建模，`token_pool` 多对多关联，主池按流动性标记。
- [x] 地址唯一键去重；provenance 区分 live/backfill；生命周期事件可追踪。

### 恢复与归档

- [x] D1 游标 `discovery_cursor` 支持断点续跑，且只前进不回退。
- [x] Reaper 将低流动性池置 INACTIVE 并留生命周期记录。
- [x] 无 WS 长连接、无付费 RPC；RPC 数据量受 dataSlice/dataSize 过滤控制。

### 工程与文档

- [x] typecheck / format / dry-run / Vitest（47 项）全绿。
- [x] `0003_discovery.sql` 迁移可执行且本地 D1 表齐全。
- [x] CHANGELOG、TEST_REPORT、KNOWN_ISSUES 已填写。
- [x] 已知问题已整理为验收清单（`KNOWN_ISSUES.md`），5 项均判定不阻塞，四要素齐全。
- [x] 项目所有者确认本阶段验收结论（2026-12-22）。
- [x] 创建 Git Tag `v0.3.0`（验收通过后）。

## 结论

实现层已满足 ROADMAP v0.3.0 完成定义与 ADR-0002 决策。项目所有者已于 2026-12-22 确认验收，并创建 Git Tag `v0.3.0`。已知问题以验收清单形式随版本接受，均不阻塞本阶段完成。
