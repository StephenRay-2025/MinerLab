# v0.3.0 变更记录

## 2026-12-22 — Discovery 实施完成

- `packages/contracts/src/discovery.ts`：新增 Token/Pool/TokenPool/LifecycleEvent/DiscoveryCursor/DiscoveryCandidate 模型与 provenance、status、scope 枚举；`selectPrimaryPool` 主池选择；`REAPER_MIN_LIQUIDITY_USD` 常量。
- `apps/worker/src/discovery/`：
  - `cex-source.ts`：CEX USDT 现货发现与过滤（杠杆/锚定/非 USDT 排除），Binance exchangeInfo + Bitget symbols 双源解析。
  - `solana-source.ts`：getProgramAccounts 用 dataSize 过滤 + dataSlice 取 mint 前 32 字节；base58 解析 mint；slot 游标。
  - `aggregator-source.ts`：GeckoTerminal pools 与 DEX Screener pairs 发现，DEX→programId 映射（Raydium/Orca/Pump.fun/Meteora）。
- `repositories/discovery.ts`：token/pool 幂等 upsert、token_pool 关联、生命周期事件、游标只进、Reaper 低流动性归档。
- `services/discovery-service.ts`：发现编排（地址唯一键去重、provenance、一币多池主池重算、游标推进、Reaper）；修复「先关联当前池再重算主池」的顺序问题。
- `scheduler/discovery-cron.ts` + `index.ts`：新增 `*/10 * * * *` 发现 Cron，单源失败隔离，写 job_runs（含各源候选统计）。
- `migrations/0003_discovery.sql`：token/pool/token_pool/lifecycle_event/discovery_cursor 五表与索引。
- 测试：新增 discovery 单测（9 项）与真实 D1 集成测试（5 项：去重、一币多池、游标续跑、Reaper、provenance）；合计 9 文件 47 用例通过。

决策依据：`ADR-0002`（已接受）。本阶段未改变冻结路线图范围。
