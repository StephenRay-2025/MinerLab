# ADR-0010: 策略 C — GitHub Actions 出口采集 + HMAC 签名回推

- **状态**：已接受（Accepted）
- **日期**：2026-12-24
- **影响版本**：v0.9.0 Hardening & Beta（P1-1 应对）
- **决策者**：项目所有者（2026-12-24 要求策略 C 一并落地）
- **相关 ADR**：ADR-0001（统一行情模型）、ADR-0009（外部调度器与 HMAC 签名）

## 1. 上下文（Context）

Cloudflare 边缘出口 IP 被 Binance、Bitget、Solana 公共 RPC 封锁（403），GeckoTerminal 免费额度 429；仅 DEX Screener 串行低频可用（5/5 200）。策略 A（`src/providers/availability.ts` 收敛到 DEX Screener、其余如实 `down`）已落地，但无法恢复其余四源。ADR-0009 已建立 GitHub Actions 定时调度与 HMAC 签名链路，Actions runner 的出口 IP 与 Cloudflare 不同，存在恢复全源采集的可能。

因 GitHub 连接器为只读权限、本地无 `gh` CLI / token，Actions 出口可达性无法由自动化预先实测；策略 C 必须在不依赖预先探测结果的前提下安全落地。

## 2. 决策（Decision）

我们将：

1. 新增 `POST /api/internal/ingest`（不纳入 OpenAPI 文档），复用 ADR-0009 的 HMAC-SHA256 签名、300 秒时间窗与 nonce 幂等；用 Zod 校验 `kind` / `source` / `ticker` / `errorCode`，并校验 `ticker.source === source` 防伪造。
2. 支持两种回推：
   - `kind="ticker"`：写统一 `market_ticker`、调用日志与 `source_status.healthy`。
   - `kind="failure"`：不写行情，写调用日志并把 `source_status` 如实标 `down` + 稳定错误码。
     因此**无论 Actions 出口是否被封，状态都真实反映**，不伪造数据。
3. 新增 `apps/worker/scripts/egress-collector.ts`（`tsx` 运行）：复用现有 Provider 的解析逻辑与 `availability.ts` 的目标清单，串行采集被封源并签名回推；`--probe` 模式只输出各源状态码、不回推。
4. `availability.ts` 增加 `EGRESS_COLLECTION_ENABLED = true` 与 `EGRESS_COLLECTION_TARGETS`；启用时 Worker 不再覆盖被封源状态，避免与回推产生状态抖动。回退策略 A 只需将该常量改为 `false`。
5. `.github/workflows/scheduler.yml` 的 `market` 任务先在 Actions 出口运行 `egress:collect` 再触发 Worker 内部任务；新增 `egress-probe` 手动触发项，可随时在 Actions 页获取出口可达性矩阵。

## 3. 变更原因（Rationale）

- 复用 ADR-0001 的统一行情模型与 Provider 解析，避免采集脚本与 Worker 出现两套口径。
- 复用 ADR-0009 的签名鉴权与 nonce 幂等，不引入新的密钥体系。
- 串行采集 + 失败如实报告，避免并行 429 与伪造健康状态。
- 不等待探测结果即可上线：若 Actions 出口可用则恢复全源；若被封则状态如实 `down`，与策略 A 等价且零额外成本。

## 4. 后果（Consequences）

### 正面

- 在零新增付费成本下恢复全源采集的可能性；探测与采集内建为 Actions 手动/定时任务。
- Worker 与 Actions 共用 Zod 契约与 Provider 解析，数据口径一致、可追溯。
- 状态始终如实，既不伪造健康也不误报降级。

### 负面 / 代价

- 增加 `tsx` 开发依赖与一次 `pnpm install`（均在免费额度内）。
- Actions 出口同样可能受上游封锁；届时 `source_status` 会如实标 `down`，需等待所有者决策策略 D（付费 API）。
- 摄入端点与触发端点共用 `TRIGGER_SECRET`，需在生产同时配置 Worker Secret 与 GitHub Secrets/Variables。

## 5. 成本影响（Cost Impact）

- **不引入新增付费成本**。GitHub Actions 公共仓库免费；私有仓库每 5 分钟一次轻量采集远低于每月 2000 分钟免费额度。`tsx` 为免费开源依赖。

## 6. 兼容性（Compatibility）

- 与冻结路线图：不改变 v0.9.0 范围或发布门槛，**否**。
- 与 ADR-0001：复用统一 Ticker/OHLCV 契约与 Provider 解析，无重复建模。
- 与 ADR-0009：复用 HMAC 签名与调度工作流，端点独立于 Cloudflare Access。
- 与策略 A：通过 `EGRESS_COLLECTION_ENABLED` 开关可一键回退。

## 7. 回滚方案（Rollback）

- 触发条件：Actions 出口采集导致异常、密钥泄露风险或需切换回策略 A。
- 回退步骤：将 `EGRESS_COLLECTION_ENABLED` 改为 `false`，停用 `scheduler.yml` 的 `egress:collect` 步骤；`POST /api/internal/ingest` 可保留但不再被调用，或同步移除。
- 数据兼容：不改写历史 `market_ticker`、`source_status` 与审计记录。

## 8. 备选方案（Alternatives Considered）

- **等待 Actions 出口探测结果再实施**：否决——GitHub 连接器只读，无法自动触发；内建 `--probe` 与运行时如实降级更安全。
- **在 Worker 内为被封源加代理**：否决——需外部代理服务，违反零新增成本红线。
- **引入付费行情/RPC API**：否决（当前）——需另开 ADR 并经所有者批准放宽成本红线。

## 9. 验收关联

- 摄入端点单测/集成测试：签名、ticker 落库、failure 如实降级、nonce 重放、source 不匹配、畸形 payload。
- `availability.ts` 单测：Worker 与 Actions 目标分组互斥、回退开关。
- 真实 Worker 冒烟：合法签名回推 ticker/failure 后 `/api/v1/sources` 与 `/api/v1/markets/tickers` 反映真实状态。
