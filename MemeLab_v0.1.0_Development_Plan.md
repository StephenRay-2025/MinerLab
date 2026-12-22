# MemeLab v0.1.0 — Foundation 开发内容计划报告

-   项目：MemeLab
-   目标版本：`v0.1.0-foundation`
-   文档类型：独立开发内容计划报告
-   计划状态：待实施
-   路线图基线：`ROADMAP.md`（冻结版）
-   运行目标：Cloudflare Workers + D1 + Pages
-   交易安全边界：仅搭建基础设施；不接入真实交易、不保存交易私钥、不产生交易信号
-   **工程参考基线**：Cloudflare 官方模板 [`cloudflare/templates/chanfana-openapi-template`](https://github.com/cloudflare/templates/tree/main/chanfana-openapi-template)（Hono + Chanfana + Zod + D1 + Vitest）
-   **修订说明**：本版在原初版计划基础上，参考上述官方模板固化了模糊的技术选型与工程范式。**仅调整实现层，不改变 `ROADMAP.md` 冻结的范围、阶段顺序、发布门槛与“零新增成本”约束**。原计划的安全红线、成本保护与验收目标全部保留。

### 本次修订要点（相对初版）

1.  API 层由“轻量路由层（待核对依赖）”明确为 **Hono + Chanfana**：OpenAPI 3.1 契约自动生成、请求由 Zod 自动校验。
2.  校验库由“Zod 或等价”统一为 **Zod 单一契约来源**，贯穿 Endpoint、D1 Model 与 Dashboard 类型。
3.  测试环境由“Vitest；按兼容性选择”明确为 **Vitest + `@cloudflare/vitest-pool-workers`**，用 `SELF.fetch` 与真实迁移做集成测试，不再依赖纯 mock 替代集成验证。
4.  配置由泛指的 Wrangler 明确为 **`wrangler.jsonc`（JSONC）+ `wrangler types` 生成 Env 类型**；启用 `observability`。
5.  迁移版本管理由自研 `schema_migrations` 表改为 **Wrangler 内置 `d1_migrations`**，避免重复造轮子。
6.  新增“契约驱动开发与前端集成”：`npm run schema` 导出 `openapi.json`，Dashboard 由生成客户端调用，禁止手写重复类型。
7.  目录结构按模板 `src/endpoints/` 一端点一文件范式重整，并保留 Monorepo 与 controller / service / repository 分层。
8.  任务拆分、测试计划、验收清单与交付物同步更新，新增“schema 一致性”“dry-run”“集成测试在真实 Worker 环境运行”等检查项。

## 1. 本阶段目标

建立一个可本地开发、可部署至 Cloudflare、具备数据库迁移、定时任务、基础 API、基础 Dashboard、访问保护和自动化测试能力的项目骨架。

采用契约优先（OpenAPI 3.1 + Zod）的工程底座：API 契约从代码自动生成并可导出供前端生成类型客户端，请求/响应在边界处自动校验，集成测试在真实 Workers 运行环境执行。

v0.1.0 不接入 Binance、Bitget、DEX Screener、GeckoTerminal 或 Solana RPC 的业务数据采集；不实现代币发现、风险评分、信号和模拟交易逻辑。

## 2. 范围

### 必须交付（P0）

1.  Git Monorepo 和基础工程规范。
2.  TypeScript、包管理和代码质量工具。
3.  Wrangler Worker 项目（`wrangler.jsonc`），启用 `observability`，生成 Env 类型。
4.  Hono + Chanfana API 框架：OpenAPI registry、`/openapi.json`、文档页、统一错误映射、request ID。
5.  Cloudflare D1 数据库绑定与 Wrangler 迁移管理（`d1_migrations`）。
6.  数据库迁移目录、迁移执行和状态验证。
7.  Health、System Info、System Status、Sources API（Zod 契约 + 自动校验）。
8.  Cron Trigger 和任务执行记录。
9.  React Dashboard 基础页与由 OpenAPI 生成的类型化 API 客户端。
10. dev / production 环境配置。
11. CI：格式检查、Lint、TypeScript、单元测试、`wrangler deploy --dry-run`、集成测试和构建。
12. 管理接口访问保护方案和配置说明。
13. README、架构说明、部署说明和阶段报告模板。

### 可选交付（P1）

-   最小化结构化日志（含 request ID 贯穿）。
-   D1 数据库连接诊断。
-   简单的系统状态卡片。
-   本地开发数据种子（仅用于测试，必须明确标记为 mock/dev，走 `--local`，不得写入远端）。
-   Chanfana D1 AutoEndpoint 用于基础表的只读管理接口（如未来审计查询需要）。

### 明确不做（Out of Scope）

-   外部市场 API 接入。
-   钱包连接、私钥管理和链上签名。
-   CEX API Key、下单和账户交易接口。
-   Solana 交易广播。
-   代币发现、风险引擎、Ring Score。
-   模拟交易和回测。
-   付费 AI API、付费行情 API、付费 RPC。
-   未经批准的 Cloudflare 付费升级。
-   已应用迁移文件的改写（变更只能通过新增迁移完成）。
-   手工编辑 Wrangler 内置的 `d1_migrations` 表。

## 3. 建议技术基线

技术选型以官方 `chanfana-openapi-template` 为参考并固定，避免初版中“或等价”“按兼容性选择”带来的实现漂移。

  ------------------------------------------------------------------------------------------------------------
  层                       选型                                                         选用理由
  ------------------------ ----------------------------------------------------------- --------------------------
  语言                     TypeScript（strict、`moduleResolution: bundler`、`noEmit`） 与官方模板一致，类型安全
  Worker                   Cloudflare Workers                                          运行目标
  HTTP 路由                Hono                                                        Workers 原生兼容、体积极小
  API / 契约               Chanfana（OpenAPI 3.1 自动生成 + 自动校验 + D1 AutoEndpoint） 契约从代码生成，减少手写文档
  校验 / 单一契约源        Zod                                                         Endpoint schema 与 D1 Model 共用
  本地/生产配置            Wrangler + `wrangler.jsonc`（JSONC）                        官方模板范式，支持注释与可观测性
  Env 类型                 `wrangler types`（`cf-typegen`）生成 `worker-configuration.d.ts` 消灭手写 `Env` 类型
  数据库                   Cloudflare D1（SQLite），迁移由 Wrangler 管理               与模板一致
  迁移管理                 `wrangler d1 migrations apply DB --local/--remote`          内置版本表，避免自研迁移系统
  OpenAPI 产物             `/openapi.json` + `/` 文档页；`npm run schema` 本地导出     契约可版本化、可供前端生成
  前端                     React + Vite                                               沿用初版
  前端 API 客户端          `@hey-api/openapi-ts`（由 `openapi.json` 生成类型客户端）     消除手写重复类型，编译期校验契约
  测试                     Vitest + `@cloudflare/vitest-pool-workers`                  真实 Worker/miniflare 环境跑集成测试
  代码规范                 ESLint + Prettier                                          沿用初版
  CI                       GitHub Actions（含 `wrangler deploy --dry-run`）             部署前验证可编译可打包
  访问控制                 Cloudflare Access；本地 dev-only 认证绕过                   沿用初版
  可观测性                 `observability.enabled = true` + request ID 贯穿            模板默认开启，便于成本与故障追踪
  ------------------------------------------------------------------------------------------------------------

依赖版本锁定（初始参考官方模板锁定版本；安装时核对并记录最终采用版本，不得无控制自动升级）：

-   `chanfana` 2.8.3、`hono` 4.11.1、`zod` 3.25.67
-   `wrangler` 4.136.1、`vitest` 4.1.10、`@cloudflare/vitest-pool-workers` 0.21.3、`typescript` 5.9.3
-   `compatibility_date` 初始沿用模板 `2025-10-08`；若调整必须记录原因并验证依赖兼容性。

技术选型原则：

-   优先使用 Workers 原生能力和少量依赖；不引入常驻 Node 服务、Docker 生产依赖或自建 VPS 作为必需条件。
-   不把 CodeSandbox 作为生产运行环境。
-   依赖必须有明确用途、维护状态和 Workers 兼容性依据，版本号锁定。
-   **契约优先**：Zod schema 是请求/响应与数据库模型的唯一来源；禁止在 Dashboard 手写与 API 不一致的类型。
-   **迁移不可变**：已应用的迁移文件不得改写，所有结构变更通过新增迁移完成。
-   **集成测试求真**：集成测试在真实 Workers 运行环境执行，不用纯 mock 替代真实 D1/路由验证。

## 4. 建议目录结构

保留 Monorepo 应用边界；`apps/worker` 内部采用官方模板的 `src/endpoints/` 一端点一文件范式，并显式划分 controller / service / repository 三层职责。

``` text
memelab/
├── apps/
│   ├── worker/
│   │   ├── src/
│   │   │   ├── index.ts                 # Hono 主路由 + Chanfana fromHono + onError
│   │   │   ├── types.ts                 # AppContext / HandleArgs（基于生成的 Env）
│   │   │   ├── endpoints/               # 控制器层：一端点一文件，定义 Zod schema
│   │   │   │   ├── health.ts
│   │   │   │   ├── system.ts            # /system/info, /system/status
│   │   │   │   ├── sources.ts
│   │   │   │   └── models/              # Zod Model（tableName/primaryKeys/schema/serializer）
│   │   │   ├── middleware/
│   │   │   │   ├── error-handler.ts     # ApiException -> MemeLab 统一错误格式
│   │   │   │   ├── response.ts          # 统一成功响应包装（{ok,data,meta}）
│   │   │   │   ├── request-id.ts
│   │   │   │   └── auth.ts
│   │   │   ├── services/                # 业务层：不依赖 Hono Context
│   │   │   │   ├── system-status.ts
│   │   │   │   └── health-check.ts
│   │   │   ├── repositories/            # 数据访问层：集中 D1 读写，避免散落 SQL
│   │   │   │   └── job-runs.ts
│   │   │   ├── scheduler/
│   │   │   │   └── cron.ts              # scheduled handler
│   │   │   └── env.ts                   # 环境配置校验（启动时快速失败）
│   │   ├── migrations/                  # Wrangler D1 迁移目录（由 d1_migrations 记录版本）
│   │   │   └── 0001_initial.sql
│   │   ├── tests/
│   │   │   ├── vitest.config.mts        # @cloudflare/vitest-pool-workers + 迁移注入
│   │   │   ├── apply-migrations.ts      # applyD1Migrations（setupFiles）
│   │   │   ├── bindings.d.ts
│   │   │   └── integration/             # SELF.fetch 集成测试
│   │   ├── worker-configuration.d.ts    # wrangler types 生成（不手工编辑）
│   │   └── wrangler.jsonc
│   └── dashboard/
│       ├── src/
│       │   ├── app/
│       │   ├── components/
│       │   ├── pages/
│       │   ├── lib/
│       │   │   └── api/                 # openapi-ts 生成的类型化客户端（自动生成，不手改）
│       │   └── styles/
│       └── vite.config.ts
├── packages/
│   ├── contracts/                       # 可共享的 Zod schema 与推导类型（可选，供前后端复用）
│   │   └── src/
│   ├── config/
│   └── shared/
├── db/
│   └── seeds/
│       └── dev_seed.sql                 # 仅本地 mock/dev 数据
├── docs/
│   ├── roadmap/ROADMAP.md
│   ├── architecture/
│   │   ├── SYSTEM_OVERVIEW.md
│   │   └── ADR_TEMPLATE.md
│   ├── decisions/                       # ADR（路线图冻结基线的变更控制）
│   ├── phases/v0.1.0/
│   │   ├── PLAN.md
│   │   ├── TEST_REPORT.md
│   │   ├── ACCEPTANCE.md
│   │   └── KNOWN_ISSUES.md
│   └── operations/DEPLOYMENT.md
├── scripts/
│   └── verify-env.ts
├── .github/workflows/ci.yml
├── .gitignore
├── .env.example
├── package.json
├── tsconfig.base.json
├── eslint.config.js
├── .prettierrc.json
└── README.md
```

目录可根据工具链适当调整，但必须保留应用边界、数据库迁移、文档、测试和部署配置的清晰分层。

分层职责约定（与专家工程规范一致）：

-   **控制器（`endpoints/`）**：定义 Zod schema、读取校验后的数据、调用 service、返回业务 data；**不写业务规则**。
-   **服务层（`services/`）**：承载系统状态聚合、健康巡检等规则与编排；**不依赖 Hono Context / 请求响应对象**。
-   **仓储层（`repositories/`）**：集中 D1 读写与外部调用；避免 N+1 与端点内散落 SQL。简单 CRUD 可使用 Chanfana D1 AutoEndpoint，复杂查询仍需显式仓储方法。
-   **契约层（`packages/contracts/` 或各端点 `models/`）**：Zod schema 与推导类型是请求/响应与表的唯一契约来源。

## 5. v0.1.0 数据库范围

本阶段只创建系统基础表，不提前创建尚未有业务逻辑支撑的大量交易表。

### 5.1 迁移版本记录（Wrangler 内置，不自建）

D1 迁移统一由 Wrangler 执行：`wrangler d1 migrations apply DB --local`（开发）与 `--remote`（部署前）。版本与执行时间记录在 D1 内置的 `d1_migrations` 表中。**不自建 `schema_migrations` 表**，不手工修改内置表；迁移文件一旦应用不得改写，结构变更通过新增编号迁移完成。迁移脚本放在 `apps/worker/migrations/`，由 `wrangler.jsonc` 定位。

### 5.2 `job_runs`

  字段            类型               说明
  --------------- ------------------ ------------------------
  id              TEXT PRIMARY KEY   执行 ID
  job_name        TEXT NOT NULL      任务名
  trigger_type    TEXT NOT NULL      cron/manual
  status          TEXT NOT NULL      running/success/failed
  started_at      INTEGER NOT NULL   开始时间
  finished_at     INTEGER            结束时间
  duration_ms     INTEGER            执行耗时
  error_code      TEXT               错误代码
  error_message   TEXT               脱敏后的错误摘要
  metadata_json   TEXT               额外元数据

索引建议：`job_name, started_at`；`status, started_at`。

### 5.3 `system_events`

  字段            类型               说明
  --------------- ------------------ -----------------
  id              TEXT PRIMARY KEY   事件 ID
  event_type      TEXT NOT NULL      事件类型
  severity        TEXT NOT NULL      info/warn/error
  source          TEXT NOT NULL      产生模块
  message         TEXT NOT NULL      脱敏摘要
  metadata_json   TEXT               结构化附加信息
  created_at      INTEGER NOT NULL   时间戳

索引建议：`created_at`；`severity, created_at`。

### 5.4 `source_status`

  字段              类型               说明
  ----------------- ------------------ --------------------------------------
  source_id         TEXT PRIMARY KEY   数据源标识
  display_name      TEXT NOT NULL      显示名称
  status            TEXT NOT NULL      not_configured/healthy/degraded/down
  last_checked_at   INTEGER            最近检查时间
  last_success_at   INTEGER            最近成功时间
  last_error_code   TEXT               最近错误代码
  updated_at        INTEGER NOT NULL   更新时间

初始数据源状态可登记为 `not_configured`，不能伪装为已连接或健康。

### 5.5 表到契约的映射

每张表在 `src/endpoints/models/` 定义一个 Zod Model（参考模板 `TaskModel` 的 `tableName` / `primaryKeys` / `schema` / `serializer` / `serializerObject`），供 Endpoint 校验、D1 AutoEndpoint 与 Dashboard 类型生成共用。SQLite 的 INTEGER 布尔/时间戳字段需在 serializer 中显式转换（如 `Boolean(obj.completed)`、unix 秒 → 毫秒），转换规则须有单元测试。

## 6. API 设计

统一业务前缀：`/api/v1`。基础设施端点（`/health`、`/openapi.json`、`/`）独立于版本前缀，与官方模板保持一致。

  方法   路径                       用途                                  访问                 实现方式
  ------ -------------------------- ------------------------------------- -------------------- -----------------------------
  GET    `/health`                  进程/Worker 存活检查                  公开或受限的最小信息  自定义 `OpenAPIRoute`
  GET    `/api/v1/system/info`      版本、环境和构建信息                  管理                 自定义 `OpenAPIRoute`
  GET    `/api/v1/system/status`    D1、Cron 最近执行和系统状态           管理                 自定义 `OpenAPIRoute` + service
  GET    `/api/v1/sources`          数据源配置状态                        管理                 自定义 / D1ListEndpoint
  GET    `/openapi.json`            OpenAPI 3.1 schema（自动生成）        公开                 Chanfana 自动生成
  GET    `/`                        API 文档页（`docs_url`）              按环境控制            Chanfana 自动生成

统一成功响应（MemeLab 格式保留不变；由响应包装中间件统一包裹，端点只返回业务 data）：

``` json
{
  "ok": true,
  "data": {},
  "meta": {
    "requestId": "..."
  }
}
```

统一错误响应：

``` json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request could not be completed",
    "details": []
  },
  "meta": {
    "requestId": "..."
  }
}
```

错误映射约定：

-   Chanfana 的 `ApiException`（请求参数/校验失败等）在全局 `app.onError` 中映射为上述格式，`error.details` 取自 `err.buildResponse()`，HTTP 状态码沿用 Chanfana（400/404 等）。
-   未知错误统一返回 500 与通用文案，记录日志但不向客户端返回堆栈、密钥、环境变量或内部绑定信息。
-   每个请求生成并透传 request ID（响应 `meta.requestId` + 日志）。
-   API 版本前缀固定；对输入和输出结构进行 Zod 类型约束；CORS 只允许配置的 Dashboard 来源，不使用通配配置。

### 6.1 契约驱动开发与前端集成（本次新增）

-   Endpoint 的 `schema`（请求 params/query/body 与响应）与 D1 Model 由 Zod 定义，作为**唯一契约来源**；Chanfana 据此自动生成 OpenAPI 3.1 文档并在运行时自动校验请求。
-   提供 `npm run schema`（`npx chanfana`）本地导出 `openapi.json`，纳入版本控制或在 CI 中校验与代码一致，防止文档漂移。
-   Dashboard 使用 `@hey-api/openapi-ts` 从 `openapi.json` 生成类型化 API 客户端，放入 `apps/dashboard/src/lib/api/`，**禁止手写与 API 重复的类型定义或请求拼接**。
-   前端调用必须处理加载态、错误态（4xx 显示可读文案、5xx 自动重试最多 3 次）与 fetch 失败的离线提示；API 错误码映射为友好文案。
-   契约变更必须先改 Zod schema → 重新导出 `openapi.json` → 重新生成客户端 → 前后端 typecheck 通过。

## 7. Cron 与任务设计

v0.1.0 只创建一个低频系统维护任务，例如每 15 分钟执行一次轻量健康巡检。此任务只检查内部依赖和记录执行结果，不调用外部市场 API。

任务必须：

-   记录开始、结束、耗时和结果到 `job_runs`。
-   捕获异常并写入脱敏错误摘要。
-   避免并发重入；若后续需要更强保证，在对应版本引入租约/幂等机制。
-   不在 Cron 中执行长时间循环。
-   对 D1 写入失败提供明确日志。
-   本地和生产环境的任务行为可区分。
-   集成测试使用 `@cloudflare/vitest-pool-workers` 触发 scheduled 事件（触发方式依所用 pool 版本确定）并断言 `job_runs` 落库，不以纯 mock 代替。

## 8. Dashboard 范围

v0.1.0 只交付基础壳层，不开发完整交易终端。

页面元素：

-   项目名称和版本号。
-   当前环境标识（local / preview / production）。
-   Worker API 健康状态。
-   D1 连接状态。
-   最近 Cron 执行时间和结果。
-   数据源列表，初始显示 `Not configured`。
-   构建信息和 request ID（诊断用途）。

页面不得显示虚构的余额、收益、交易次数或已连接数据源。空状态必须明确标记为尚未接入。所有业务数据须来自生成的类型化客户端调用真实 API。

## 9. 开发任务拆分与顺序

  -------------------------------------------------------------------------------------------------------------------------------
               顺序 ID            任务                                     依赖        完成证据
  ----------------- ------------- ---------------------------------------- ----------- ---------------------------------------------
                  1 F001          创建 Monorepo 仓库和分支规范               无          仓库、README

                  2 F002          初始化 workspace、TypeScript、代码规范、   F001        install、lint、typecheck、cf-typegen
                                  wrangler.jsonc 与 Env 类型生成                        

                  3 F003          初始化 Hono + Chanfana Worker：主路由、     F002        `/` 文档页与 `/openapi.json` 可访问；
                                  OpenAPI registry、统一错误映射、                       onError 映射测试通过
                                  request ID、observability                             

                  4 F004          建立 D1 binding 与本地数据库，确认          F003        D1 本地读写测试；dry-run 通过
                                  Wrangler 迁移管理                                      

                  5 F005          编写迁移脚本与基础表，定义 Zod Model 与     F004        迁移应用报告、schema 导出、序列化单测
                                  serializer                                            

                  6 F006          实现 health/system/info/system/status/    F003、F005  `SELF.fetch` 集成测试通过
                                  sources 端点（Zod 校验、统一响应包装）                 

                  7 F007          导出 openapi.json 并生成 Dashboard 类型化   F006        生成物与前后端 typecheck 通过
                                  客户端                                                

                  8 F008          实现 Cron 与 job_runs 记录                  F005        scheduled 触发后 job_runs 落库

                  9 F009          创建 Dashboard 壳层（React + Vite）         F002        本地页面截图/构建

                 10 F010          Dashboard 通过生成客户端调用 API（含        F007、F009  联调测试；加载/错误/离线态验证
                                  加载态、错误态、离线提示）                              

                 11 F011          配置 Access 和环境隔离                      F003、F009  未授权访问被拒绝

                 12 F012          建立 CI 与部署流程（含 dry-run、Vitest     全部        CI 运行记录
                                  cloudflare pool、predeploy 迁移）                      

                 13 F013          完成文档和验收                             全部        报告、Tag
  -------------------------------------------------------------------------------------------------------------------------------

## 10. 测试计划

### 单元测试

-   API 统一响应格式与错误映射（含 `ApiException` → `ok:false` 映射）。
-   request ID 生成与透传。
-   环境配置校验（启动时快速失败）。
-   Cron 任务状态转换。
-   Zod Model 的 serializer 转换（布尔、时间戳、脱敏）。

### 集成测试（真实 Worker 环境）

使用 Vitest + `@cloudflare/vitest-pool-workers`，通过 `SELF.fetch` 调用真实 Worker、通过 `applyD1Migrations` 在 setup 中应用真实迁移（隔离存储），不以纯 mock 替代。

-   Worker 路由响应与 OpenAPI 校验（缺字段/非法输入返回 400）。
-   D1 建表、插入、查询与序列化转换。
-   Cron 执行后生成 `job_runs`。
-   数据库不可用时返回受控错误。
-   未授权请求不能访问管理接口。
-   `/openapi.json` 与端点契约一致（schema 一致性检查）。

### 构建与部署测试

-   安装依赖。
-   Lint、Prettier 检查。
-   TypeScript typecheck（前后端）。
-   Unit tests。
-   `wrangler deploy --dry-run`（验证可编译可打包）。
-   Dashboard build。
-   Worker 本地预览。
-   Cloudflare Preview 部署（迁移用 `--remote` 在 `predeploy` 执行）。
-   正式环境部署需人工确认。

## 11. Cloudflare 成本与配额保护

-   开发前核对当前 Cloudflare 账户计划和各产品免费额度。
-   不假设 Workers、D1、Pages 或 Cron 无限免费。
-   记录 Worker 请求量、CPU 时间、D1 读写和存储使用量；利用 `observability` 与 request ID 做资源追踪。
-   为日志设置保留策略，避免无限增长。
-   不启用付费附加服务，除非项目所有者明确批准。
-   如果某项实现可能触发付费或超额费用，先暂停并报告，不自动开通。

## 12. 安全要求

-   不收集、不存储交易所 API Secret 或钱包私钥。
-   `.env`、Wrangler secrets 和凭据不得提交 Git。
-   `.env.example` 只能包含变量名和无敏感示例值。
-   管理路由必须有访问保护；生产环境不得启用开发认证绕过。
-   OpenAPI 文档页与 `/openapi.json` 的公开范围须按环境明确配置，不泄露内部绑定信息。
-   日志必须脱敏；错误响应不返回堆栈、密钥、环境变量或内部绑定信息。
-   CORS 使用明确的允许来源。
-   不创建真实交易路由或签名代码。

## 13. v0.1.0 验收清单

### 工程基础

-   [ ] 仓库可从干净环境安装依赖并启动。
-   [ ] TypeScript、Lint、Prettier 配置可用。
-   [ ] 目录和模块边界清晰，controller / service / repository 分层明确。

### Cloudflare

-   [ ] Worker 本地运行正常。
-   [ ] Preview 部署成功。
-   [ ] D1 binding 正常。
-   [ ] D1 migration 可执行且 `d1_migrations` 有版本记录。
-   [ ] Cron 能触发并留下执行记录。
-   [ ] `wrangler deploy --dry-run` 通过。

### API 与契约

-   [ ] `/health` 返回正确状态。
-   [ ] `/api/v1/system/info` 返回版本和环境信息。
-   [ ] `/api/v1/system/status` 返回真实系统状态。
-   [ ] `/api/v1/sources` 显示真实配置状态。
-   [ ] `/openapi.json` 可访问且与 Zod 契约一致（`npm run schema` 无差异）。
-   [ ] Dashboard 类型来自生成的客户端，无手写重复类型。
-   [ ] 非法输入被 Zod 自动校验并返回 400 统一错误格式。

### 测试与安全

-   [ ] 单元测试通过。
-   [ ] 集成测试在真实 Workers 环境运行并通过（非纯 mock）。
-   [ ] CI 全部通过。
-   [ ] 管理 API 未授权访问被拒绝。
-   [ ] 仓库无密钥和私钥。
-   [ ] 生产环境无开发绕过。
-   [ ] 无真实交易执行代码。

### 文档与版本

-   [ ] README 完整。
-   [ ] 部署说明完整。
-   [ ] `TEST_REPORT.md` 已填写。
-   [ ] `ACCEPTANCE.md` 已由项目所有者确认。
-   [ ] `KNOWN_ISSUES.md` 已更新。
-   [ ] 创建 Git Tag `v0.1.0`。

## 14. 交付物

必须交付：

1.  可运行的 Monorepo 源码。
2.  Wrangler 配置（`wrangler.jsonc`）与 Cloudflare 绑定说明、生成的 Env 类型。
3.  D1 初始迁移文件与 `d1_migrations` 记录说明。
4.  API 路由及契约（Zod schema + 自动生成的 `openapi.json`）。
5.  Dashboard 类型化 API 客户端（由 OpenAPI 生成）。
6.  基础 Dashboard。
7.  Cron 任务和运行记录。
8.  CI 工作流（含 dry-run 与真实环境集成测试）。
9.  README 和部署文档。
10. 测试报告。
11. 验收报告。
12. 已知问题清单。
13. Git Tag `v0.1.0`（仅在验收通过后创建）。

## 15. 实施约束与决策点

### 已依据模板决策（本次修订已固化，无需重复确认）

-   API 框架：Hono + Chanfana；校验：Zod；测试：Vitest + cloudflare pool；配置：`wrangler.jsonc`；迁移：Wrangler 内置 `d1_migrations`；前端客户端：由 `openapi.json` 生成。
-   上述选型均以 Workers 兼容性、依赖锁定与“零新增成本”为前提；如引入新依赖必须先核对用途、维护状态与配额影响。

### 开发开始前仍需确认

-   Git 托管位置及仓库可见性。
-   Cloudflare 账户中可用的 Workers、D1、Pages 和 Cron 配额。
-   域名和 Dashboard 的最终访问域名。
-   是否使用 GitHub Actions；若仓库不在 GitHub，替换为对应 CI。
-   是否已启用 Cloudflare Access；若未启用，先确认可用方案及其成本。
-   `/openapi.json` 与文档页在生产环境的公开范围。

未确认项可以先使用本地开发配置推进，但不得假定生产环境已具备对应资源。任何范围、阶段顺序、关键技术选型或发布门槛变更，须按 `ROADMAP.md` 第 8 节创建 ADR 并经项目所有者确认。

------------------------------------------------------------------------

**阶段结论：** v0.1.0 的成功标准是建立一个可信赖、契约驱动、可验证的工程底座，而不是展示交易能力。完成并验收后，才进入 v0.2.0 Market Data。
