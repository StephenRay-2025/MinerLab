-- Migration number: 0013   AlphaEngine G3 Portfolio Risk & Kill Switch
-- 组合限额版本记录、一键停机状态与每日风控统计；纯模拟环境，无真实交易/密钥字段。

CREATE TABLE IF NOT EXISTS portfolio_risk_config (
    id           TEXT PRIMARY KEY,
    version      INTEGER NOT NULL,
    limits_json  TEXT NOT NULL,
    evidence     TEXT NOT NULL,
    updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS kill_switch_state (
    id            TEXT PRIMARY KEY,
    active        INTEGER NOT NULL,
    reason        TEXT,
    activated_by  TEXT,
    activated_at  INTEGER,
    released_by   TEXT,
    released_at   INTEGER,
    updated_at    INTEGER NOT NULL
);

INSERT OR IGNORE INTO kill_switch_state
    (id, active, reason, activated_by, activated_at, released_by, released_at, updated_at)
VALUES
    ('global', 0, NULL, NULL, NULL, NULL, NULL, strftime('%s','now') * 1000);

CREATE TABLE IF NOT EXISTS risk_daily_stat (
    account_id    TEXT NOT NULL,
    day_key       TEXT NOT NULL,
    notional      REAL NOT NULL DEFAULT 0,
    realized_pnl  REAL NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (account_id, day_key)
);

CREATE INDEX IF NOT EXISTS idx_risk_daily_day ON risk_daily_stat(day_key);
