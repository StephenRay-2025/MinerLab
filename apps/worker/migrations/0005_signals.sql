-- Migration number: 0005   MemeLab v0.5.0 Scoring & Signals
-- 策略版本、特征快照、评分、信号、拒绝原因、影子运行表现；全部影子，无交易表。

CREATE TABLE IF NOT EXISTS strategy_version (
    strategy_version  TEXT PRIMARY KEY,
    effective_at      INTEGER NOT NULL,
    weights_json      TEXT NOT NULL,
    description       TEXT
);

CREATE TABLE IF NOT EXISTS feature_snapshot (
    snapshot_id    TEXT PRIMARY KEY,
    token_id       TEXT NOT NULL,
    scope          TEXT NOT NULL,
    timestamp      INTEGER NOT NULL,
    indicators_json TEXT NOT NULL,
    risk_verdict   TEXT NOT NULL,
    source_refs    TEXT NOT NULL,
    created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_snapshot_token ON feature_snapshot(token_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS score_evaluation (
    id               TEXT PRIMARY KEY,
    snapshot_id      TEXT NOT NULL,
    token_id         TEXT NOT NULL,
    ring_score       REAL NOT NULL,
    confidence       REAL NOT NULL,
    confidence_basis TEXT NOT NULL,
    components_json  TEXT NOT NULL,
    strategy_version TEXT NOT NULL,
    created_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_score_snapshot ON score_evaluation(snapshot_id);
CREATE INDEX IF NOT EXISTS idx_score_token ON score_evaluation(token_id, created_at DESC);

CREATE TABLE IF NOT EXISTS signal (
    signal_id        TEXT PRIMARY KEY,
    token_id         TEXT NOT NULL,
    scope            TEXT NOT NULL,
    action           TEXT NOT NULL,
    direction        TEXT NOT NULL,
    tag              TEXT NOT NULL,
    dedupe_key       TEXT NOT NULL,
    ring_score       REAL NOT NULL,
    confidence       REAL NOT NULL,
    snapshot_id      TEXT NOT NULL,
    strategy_version TEXT NOT NULL,
    created_at       INTEGER NOT NULL,
    UNIQUE(dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_signal_token ON signal(token_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reject_reason (
    id               TEXT PRIMARY KEY,
    token_id         TEXT NOT NULL,
    reason           TEXT NOT NULL,
    stage            TEXT NOT NULL,
    strategy_version TEXT NOT NULL,
    observed_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reject_token ON reject_reason(token_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS signal_outcome (
    signal_id    TEXT PRIMARY KEY,
    observed_at  INTEGER NOT NULL,
    price_at_signal REAL,
    price_after  REAL,
    note         TEXT NOT NULL
);
