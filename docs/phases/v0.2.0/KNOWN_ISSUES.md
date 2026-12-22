# v0.2.0 已知问题

---

编号 影响 问题 规避措施 后续版本

---

K01 中 未对真实外部 API 做联网冒烟 注入式 fetch + 真实响应形状 mock 验证 v0.9.0 Beta 阶段补真实调用
解析与错误路径 观察
K02 低 RateLimiter 状态单次执行内注入， 降低 cron 频率（2 分钟） v0.9.0 评估 Durable
未跨 Cron 持久化 保守控制调用量 Object 精确限流
K03 低 聚合源与 RPC 仅实现 ticker 能力 按 describe 能力声明跳过； v0.3.0 Discovery 按需
（OHLCV/orderbook/trades 未实现） 上层不调用不支持方法 补齐
K04 低 DEX Screener / GeckoTerminal 的 以 SOL 等主流符号/地址 v0.3.0 接入真实池发现
symbol 查询为搜索式，可能返回非预 为默认目标，解析时取首个
期 pool 有效价格 pair
K05 信息 Solana RPC 的 ticker 用 token 仅用于连通性验证，不进 v0.3.0 用真实价格源
supply 占位，不代表市场价格 入价格类下游消费

---

## 说明

- K01/K02 为 ADR-0001 明确接受的简化，不阻塞 v0.2.0 验收。
- K03–K05 属能力边界，已在 describe 与文档中如实标注，不构成伪造数据。
- 无阻塞项；所有问题均不影响“无效数据不入有效行情”与“真实健康状态”两条红线。
