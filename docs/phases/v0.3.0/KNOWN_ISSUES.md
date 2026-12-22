# v0.3.0 已知问题

---

编号 影响 问题 规避措施 后续版本

---

K01 中 未对真实链上/聚合 API 做联网冒烟 注入式 fetch + 真实响应形状 mock v0.9.0 Beta 观察补验证
验证解析与错误路径
K02 中 getProgramAccounts 在公共 RPC 上常有 dataSize 使用 dataSize 过滤 + dataSlice v0.4.0 风险引擎按需深解析
限制与返回规模上限，完整度依赖服务商策略 切片 + limit 控制；游标续跑
K03 中 Solana 仅做基础 mint 发现，未深解析交易池储备/ 以 GeckoTerminal 池数据补流动性 v0.4.0 风险引擎落地
流动性（Raydium/Pump.fun 账户布局复杂） 字段；programId 映射覆盖主流 DEX
K04 低 CEX 候选不带流动性字段，Reaper 对 CEX 池可能 CEX 池 liquidity_usd 为 null 时 v0.4.0 接入深度数据后完善
误判（null 视为低于阈值） 以状态显式管理，不自动入风险
K05 信息 DEX→programId 映射仅覆盖主流 DEX 未映射的 dex 记 program_id=null， v0.4.0 视需要扩展
不影响实体发现

---

## 说明

- K01/K02 为 ADR-0002 明确接受的简化（轮询 + 切片 + 游标），不阻塞 v0.3.0 验收。
- K03–K05 属能力边界，已在 describe 与文档中如实标注，不构成伪造数据。
- 无阻塞项；所有问题均不影响「重复发现不产生重复实体」「一币多池关系正确」「断点可恢复」三条红线。
