-- Migration number: 0008   MemeLab v0.9.0 Hardening & Beta
-- 稳定性加固：租约/幂等、熔断、限流、安全暂停事件、资源采样。
-- 约束：仅 D1 表与索引；不含 Durable Object 绑定、KV 付费绑定或任何付费服务。
-- 约束：不存私钥/API Secret/账户凭证，事件文案由服务端脱敏生成。

-- H001：任务租约。资源键唯一保证同一时刻只有一个持有者；
-- idempotency_key 唯一保证同一逻辑任务不会被重复执行（释放后仍保留行用于幂等判定）。
CREATE TABLE IF NOT EXISTS task_lease (
    resource_key     TEXT PRIMARY KEY,
    owner_id         TEXT NOT NULL,
    idempotency_key  TEXT NOT NULL UNIQUE,
    acquired_at      INTEGER NOT NULL,
    expires_at       INTEGER NOT NULL,
    renewed_at       INTEGER NOT NULL,
    version          INTEGER NOT NULL DEFAULT 1,
    status           TEXT NOT NULL DEFAULT 'ACTIVE'
);

CREATE INDEX IF NOT EXISTS idx_task_lease_expiry ON task_lease(status, expires_at);

-- H003：跨请求持久化熔断状态（CLOSED / OPEN / HALF_OPEN）。
CREATE TABLE IF NOT EXISTS circuit_breaker_state (
    breaker_key      TEXT PRIMARY KEY,
    state            TEXT NOT NULL,
    failure_count    INTEGER NOT NULL DEFAULT 0,
    success_count    INTEGER NOT NULL DEFAULT 0,
    opened_at        INTEGER,
    next_probe_at    INTEGER,
    last_error_code  TEXT,
    updated_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_circuit_state_updated ON circuit_breaker_state(state, updated_at DESC);

-- H003：跨请求持久化窗口计数（D1 条件更新，无需 DO/KV）。
CREATE TABLE IF NOT EXISTS rate_limit_counter (
    counter_key      TEXT PRIMARY KEY,
    window_start     INTEGER NOT NULL,
    cost             INTEGER NOT NULL DEFAULT 0,
    updated_at       INTEGER NOT NULL
);

-- H003 / H007：安全暂停与事件记录。暂停状态由最新 PAUSE/RESUME 事件推导，
-- 状态不可用时按「已暂停」处理（故障安全失败优先）。
CREATE TABLE IF NOT EXISTS incident_log (
    id               TEXT PRIMARY KEY,
    kind             TEXT NOT NULL,
    severity         TEXT NOT NULL,
    source           TEXT NOT NULL,
    message          TEXT NOT NULL,
    details          TEXT,
    created_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_incident_created ON incident_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_incident_kind_created ON incident_log(kind, created_at DESC);

-- H006：CPU 代理指标（执行耗时）、D1 读写行数、外部调用计数。
CREATE TABLE IF NOT EXISTS resource_usage_sample (
    id               TEXT PRIMARY KEY,
    scope            TEXT NOT NULL,
    task_key         TEXT NOT NULL,
    duration_ms      INTEGER NOT NULL,
    d1_read_rows     INTEGER NOT NULL DEFAULT 0,
    d1_write_rows    INTEGER NOT NULL DEFAULT 0,
    external_calls   INTEGER NOT NULL DEFAULT 0,
    recorded_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resource_recorded ON resource_usage_sample(recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_resource_task_recorded ON resource_usage_sample(task_key, recorded_at DESC);

-- H004：对现有高频查询补索引。注意现有列名：
-- job_runs.started_at（0001）、signal.created_at（0005）、
-- provider_call_log.source / observed_at（0002，无 source_id/created_at 列）。
CREATE INDEX IF NOT EXISTS idx_job_runs_started_at ON job_runs(started_at);
CREATE INDEX IF NOT EXISTS idx_signal_created_at ON signal(created_at);
CREATE INDEX IF NOT EXISTS idx_provider_call_source_created ON provider_call_log(source, observed_at);
