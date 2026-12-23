# ADR-0009: 使用 GitHub Actions cron + HMAC 签名 HTTP 端点替代 Workers 原生 Cron

- **状态**：已接受（Accepted）
- **日期**：2026-12-23
- **影响版本**：v0.9.0 Hardening & Beta（P1-4 修复）
- **决策者**：项目所有者（2026-12-23 选择方案 B）
- **相关 ADR**：ADR-0008（幂等租约/熔断/安全暂停）、ROADMAP 零新增付费成本红线

## 1. 上下文（Context）

Cloudflare 边缘部署预检发现：Workers Free 账户的 Cron 触发器限额为 **0**（`[code: 10072]`），当前架构注册的 6 个 Cron（`*/2` 市场采集、`*/10` 发现、`*/15` 健康巡检、`*/20` 信号、`*/30` 风险、`7 * * * *` 维护）在免费计划上全部无法运行。升级 Workers Paid 需约 $5/月，与冻结的「零新增付费成本」红线冲突。所有者选择方案 B：保留免费计划，改用外部免费调度器调用 Worker 的 HTTP 触发端点。

## 2. 决策（Decision）

我们将：

1. 在 Worker 新增内部端点 `POST /api/internal/trigger`，**不纳入 OpenAPI 公开文档**，不受 Cloudflare Access 保护（GitHub Actions 无法提供 Access 断言头）。
2. 端点使用 **HMAC-SHA256 请求签名** + **时间戳防重放窗口** + **nonce 幂等键** 三重防护：
   - 共享密钥 `TRIGGER_SECRET` 通过 Wrangler Secret 配置，永不入库、不写入代码。
   - 请求头：`X-MemeLab-Timestamp`（Unix 秒）、`X-MemeLab-Nonce`（UUID）、`X-MemeLab-Signature`（hex HMAC-SHA256，签名内容为 `${timestamp}.${method}.${path}.${rawBody}`）。
   - 时间戳偏差 > 300 秒拒绝；nonce 写入 D1 `task_lease` 的 `idempotency_key`，重复请求返回 `duplicate`。
3. `task` 参数限定为白名单：`market` / `discovery` / `risk` / `signal` / `health` / `maintenance`，分别映射到现有 6 个任务函数；未知任务拒绝。
4. 端点返回 `202 Accepted` 并用 `ctx.waitUntil` 后台执行任务，避免长采集阻塞 HTTP 响应；真实执行结果写入 `job_runs`，通过 `/api/v1/system/status` 查询。
5. 新增 `.github/workflows/scheduler.yml`，用 GitHub Actions `schedule` 事件按频率触发；密钥走 GitHub Secrets（`MEMELAB_TRIGGER_SECRET`），目标 URL 走 Variables（`MEMELAB_WORKER_URL`）；日志只输出任务名与 HTTP 状态码，不输出签名或密钥。
6. GitHub Actions 的 cron 最小可靠间隔为 5 分钟，因此市场采集从 `*/2` 调整为 `*/5`（每 5 分钟），其余频率保持不变；在文档中如实披露该偏差。

## 3. 变更原因（Rationale）

- Workers Free 的 0 cron 限额是平台硬限制，无法在零成本下绕过。
- HMAC 签名是机器对机器鉴权的标准实践，不依赖浏览器 Cookie 或 Cloudflare Access，适合 CI 环境。
- 复用 ADR-0008 的 `task_lease` 幂等键，避免新增状态表；nonce 防重放与幂等共用一套机制。
- 202 + `waitUntil` 与现有 Workers 任务模型一致，避免把 150 秒采集塞进 HTTP 请求。

## 4. 后果（Consequences）

### 正面

- 在免费计划上恢复全部定时任务，守住零新增付费成本红线。
- 签名 + 时间戳 + nonce 三层防护，端点可安全暴露在公网而不泄露密钥。
- 任务执行仍走现有熔断/安全暂停/健康降级链路，不改变业务红线。

### 负面 / 代价

- 依赖 GitHub Actions 可用性；其 cron 在高峰期可能延迟数分钟，且最小间隔 5 分钟。
- 需要在 GitHub 仓库配置 Secrets/Variables，生产部署时多一步手工配置。
- 端点不出现在 OpenAPI 文档，运维需额外记录调用方式（见 RUNBOOK）。

## 5. 成本影响（Cost Impact）

- **不引入新增付费成本**。GitHub Actions 公共仓库调度完全免费；私有仓库每月 2000 分钟免费额度，本方案每日约 300 次轻量请求（< 10 分钟/月），远低于额度。
- Workers Free 请求与 D1 读写仍在免费额度内。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.9.0 范围或发布门槛，**否**。
- 与 ADR-0008：复用租约/幂等/熔断/安全暂停，endpoint 只做触发，不绕开守卫。
- 与 v0.1.0 骨架：沿用统一响应信封与 request ID；触发端点错误也走 `onError` 映射。
- 与生产 Access：触发端点独立于 `/api/v1/*`，不要求 Access 断言头；管理 API 与文档页的生产保护保持不变。

## 7. 回滚方案（Rollback）

- 触发条件：GitHub Actions 不可用、签名机制出现安全问题，或所有者选择升级 Workers Paid。
- 回退步骤：删除 trigger 端点与 scheduler 工作流；若升级到 Workers Paid，恢复 `wrangler.jsonc` 的原生 `triggers.crons`（代码中的 `scheduled` handler 已保留，无需改动业务逻辑）。
- 数据兼容：`task_lease` 的 nonce 记录保留，不改写历史执行记录。

## 8. 备选方案（Alternatives Considered）

- **升级 Workers Paid 恢复原生 Cron**：否决——违反零新增付费成本红线，须另开 ADR 并获成本批准。
- **接受无自动采集、Dashboard 显示空态**：否决——无法完成 v0.2–v0.8 的数据闭环，Beta 观察无意义。
- **无鉴权的公开触发端点**：否决——任何人都可触发采集，会被滥用并放大上游流量。

## 9. 验收关联

- 触发端点单测/集成测试：签名正确、签名错误、时间戳过期、nonce 重放、任务白名单、幂等与分发。
- 本地/边缘冒烟：用正确签名调用端点返回 202，`job_runs` 出现对应任务记录。
- `docs/phases/v0.9.0/BETA_PREFLIGHT.md` P1-4 状态更新为已修复。
