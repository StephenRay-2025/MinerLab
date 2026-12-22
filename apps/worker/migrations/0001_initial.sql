-- Migration number: 0001   MemeLab v0.1.0 Foundation
-- 仅创建系统基础表；不创建任何交易、钱包或市场数据表。

CREATE TABLE IF NOT EXISTS job_runs (
    id              TEXT PRIMARY KEY,
    job_name        TEXT NOT NULL,
    trigger_type    TEXT NOT NULL,
    status          TEXT NOT NULL,
    started_at      INTEGER NOT NULL,
    finished_at     INTEGER,
    duration_ms     INTEGER,
    error_code      TEXT,
    error_message   TEXT,
    metadata_json   TEXT
);

CREATE INDEX IF NOT EXISTS idx_job_runs_name_started ON job_runs(job_name, started_at);
CREATE INDEX IF NOT EXISTS idx_job_runs_status_started ON job_runs(status, started_at);

CREATE TABLE IF NOT EXISTS system_events (
    id              TEXT PRIMARY KEY,
    event_type      TEXT NOT NULL,
    severity        TEXT NOT NULL,
    source          TEXT NOT NULL,
    message         TEXT NOT NULL,
    metadata_json   TEXT,
    created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_system_events_created ON system_events(created_at);
CREATE INDEX IF NOT EXISTS idx_system_events_severity_created ON system_events(severity, created_at);

CREATE TABLE IF NOT EXISTS source_status (
    source_id         TEXT PRIMARY KEY,
    display_name      TEXT NOT NULL,
    status            TEXT NOT NULL,
    last_checked_at   INTEGER,
    last_success_at   INTEGER,
    last_error_code   TEXT,
    updated_at        INTEGER NOT NULL
);

-- 数据源初始状态：明确登记为 not_configured，不伪装为已连接。
INSERT OR IGNORE INTO source_status (source_id, display_name, status, updated_at) VALUES
    ('binance',        'Binance',        'not_configured', strftime('%s','now') * 1000),
    ('bitget',         'Bitget',         'not_configured', strftime('%s','now') * 1000),
    ('dex_screener',   'DEX Screener',   'not_configured', strftime('%s','now') * 1000),
    ('geckoterminal',  'GeckoTerminal',  'not_configured', strftime('%s','now') * 1000),
    ('solana_rpc',     'Solana RPC',     'not_configured', strftime('%s','now') * 1000);
