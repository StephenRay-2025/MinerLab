-- Migration number: 0004   MemeLab v0.4.0 Risk Engine
-- 数据驱动规则 + 版本化规则集 + 可追溯证据；缺失数据保守化。

CREATE TABLE IF NOT EXISTS rule_set (
    version       TEXT PRIMARY KEY,
    effective_at  INTEGER NOT NULL,
    rule_codes    TEXT NOT NULL,
    description   TEXT
);

CREATE TABLE IF NOT EXISTS rule (
    code          TEXT NOT NULL,
    version       TEXT NOT NULL,
    scope         TEXT NOT NULL,
    kind          TEXT NOT NULL,
    severity      TEXT NOT NULL,
    points        INTEGER NOT NULL,
    threshold     REAL,
    expected      TEXT,
    source        TEXT NOT NULL,
    enabled       INTEGER NOT NULL,
    hard_reject   INTEGER NOT NULL,
    description   TEXT NOT NULL,
    PRIMARY KEY (code, version)
);

CREATE INDEX IF NOT EXISTS idx_rule_scope_version ON rule(scope, version, enabled);

CREATE TABLE IF NOT EXISTS risk_evaluation (
    id            TEXT PRIMARY KEY,
    token_id      TEXT NOT NULL,
    scope         TEXT NOT NULL,
    verdict       TEXT NOT NULL,
    score         INTEGER NOT NULL,
    rule_version  TEXT NOT NULL,
    not_checked   TEXT NOT NULL,
    observed_at   INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_eval_token ON risk_evaluation(token_id, created_at DESC);

CREATE TABLE IF NOT EXISTS risk_evidence (
    id            TEXT PRIMARY KEY,
    evaluation_id TEXT NOT NULL,
    code          TEXT NOT NULL,
    state         TEXT NOT NULL,
    observed      TEXT,
    source        TEXT NOT NULL,
    explanation   TEXT NOT NULL,
    created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_evidence_eval ON risk_evidence(evaluation_id);

CREATE TABLE IF NOT EXISTS not_checked (
    token_id      TEXT NOT NULL,
    item          TEXT NOT NULL,
    reason        TEXT NOT NULL,
    rule_version  TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    PRIMARY KEY (token_id, item)
);
