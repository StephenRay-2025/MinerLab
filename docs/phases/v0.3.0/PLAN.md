# MemeLab v0.3.0 — Discovery 阶段计划

- 阶段：v0.3.0 Discovery
- 状态：已实施（待验收）
- 基线：`ROADMAP.md`（冻结版）、`ADR-0002`（已接受）
- 上游依赖：v0.1.0 Foundation、v0.2.0 Market Data（统一行情模型、Provider）
- 交易安全边界：仅发现与建模；不评分、不下单、无付费 RPC

## 1. 阶段目标

发现 CEX USDT 现货交易对与 Solana Token/Pool，分别建模并建立一币多池关联，实现去重、状态变化、归档与断点续跑，为风险引擎提供候选实体。

## 2. 范围

### 必须交付（P0）

1.  CEX USDT 现货交易对发现与不适用产品过滤（杠杆/锚定/低流动）。
2.  Solana Token 与 Pool 发现：链上 `getProgramAccounts`（dataSize/memcmp/dataSlice）与 GeckoTerminal/DEX Screener 双路径。
3.  Token（mint 唯一键）与 Pool（pair+DEX+programId+地址）分别建模，`token_pool` 多对多关联，主池标记。
4.  地址唯一键去重；`provenance` 区分 live/backfill；状态变化与生命周期事件。
5.  D1 游标 `discovery_cursor`（last_slot/offset）支持断点续跑。
6.  Reaper 将低流动性池置 INACTIVE 归档。
7.  独立测试与断点恢复测试。

### 可选交付（P1）

- 发现结果的最小 API（供 v0.7.0 Dashboard 预研）。
- RPC 调用成本看板。

### 明确不做（Out of Scope）

- 风险评分、信号、交易；WS 长连接监听；付费 RPC；全量链上索引。

## 3. 架构决策（依据 ADR-0002）

- Cron 轮询 + D1 游标替代 WS 流式监听，满足 Workers 约束并天然可恢复、幂等。
- 双路径（链上 + 第三方 API）互补；`getProgramAccounts` 过滤切片控制数据量与成本。

## 4. 数据模型增量

- `token`、`pool`、`token_pool`（多对多，含 is_primary）、`discovery_cursor`、`lifecycle_event`。
- 沿用 v0.1.0 `job_runs`/`system_events`，v0.2.0 统一模型。

## 5. 任务拆分与顺序

---

序 ID 任务 依赖 完成证据

---

1 D001 CEX USDT 交易对发现与过滤 v0.2.0 M003/M004 发现列表 + 过滤单测
2 D002 Token/Pool 模型与多对多关联 无 contracts 类型 + 单测
3 D003 Solana 链上发现（过滤/切片） D002 RPC 解析单测 + 成本记录
4 D004 第三方 API 发现路径 D002、M005 聚合解析单测
5 D005 去重 / provenance / 生命周期 D002–D004 去重与状态变化测试
6 D006 D1 游标与断点续跑 D003–D005 中断后从游标恢复测试
7 D007 Reaper 低流动性归档 D005 归档测试
8 D008 集成测试与文档验收 全部 集成测试 + ACCEPTANCE

---

## 6. 测试计划

- 单元：模型序列化、去重、主池选择、生命周期状态转换、游标推进。
- 集成：重复发现不重复实体；一币多池关系正确；断点恢复；归档生效。
- 构建：`format:check`、typecheck、dry-run、Vitest 全绿。

## 7. 验收清单

- [ ] 候选可持续发现与更新；重复发现无重复实体。
- [ ] 一币多池关系正确，生命周期可追踪，断点可从游标恢复。
- [ ] 无 WS 长连接、无付费 RPC；RPC 数据量受过滤切片控制。
- [ ] 文档五件套与 Git Tag `v0.3.0`（验收通过后）完成。

## 8. 成本与安全约束

RPC 调用是主要消耗点；限流退避；发现完整度依赖服务商策略，需在早期做可行性 spike；免费额度不足先暂停上报。
