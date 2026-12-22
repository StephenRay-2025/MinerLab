-- Migration number: 0006   MemeLab v0.6.0 Paper Trading
-- 纯模拟交易：账户、流水、订单、成交、仓位、审计。无真实交易表/密钥字段。

CREATE TABLE IF NOT EXISTS sim_account (
    account_id     TEXT PRIMARY KEY,
    base_currency  TEXT NOT NULL,
    cash           REAL NOT NULL,
    locked_cash    REAL NOT NULL,
    realized_pnl   REAL NOT NULL,
    updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ledger_entry (
    id          TEXT PRIMARY KEY,
    account_id  TEXT NOT NULL,
    type        TEXT NOT NULL,
    amount      REAL NOT NULL,
    currency    TEXT NOT NULL,
    ref_id      TEXT NOT NULL,
    memo        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger_entry(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_ref ON ledger_entry(ref_id);

CREATE TABLE IF NOT EXISTS sim_order (
    order_id          TEXT PRIMARY KEY,
    client_order_id   TEXT NOT NULL UNIQUE,
    account_id        TEXT NOT NULL,
    token_id          TEXT NOT NULL,
    scope             TEXT NOT NULL,
    side              TEXT NOT NULL,
    status            TEXT NOT NULL,
    price             REAL NOT NULL,
    amount            REAL NOT NULL,
    filled            REAL NOT NULL,
    fee               REAL NOT NULL,
    strategy_version  TEXT NOT NULL,
    signal_id         TEXT,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_order_account ON sim_order(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS fill (
    id          TEXT PRIMARY KEY,
    order_id    TEXT NOT NULL,
    trade_id    TEXT NOT NULL,
    price       REAL NOT NULL,
    amount      REAL NOT NULL,
    fee         REAL NOT NULL,
    liquidity   REAL,
    created_at  INTEGER NOT NULL,
    UNIQUE(order_id, trade_id)
);

CREATE INDEX IF NOT EXISTS idx_fill_order ON fill(order_id);

CREATE TABLE IF NOT EXISTS position (
    token_id      TEXT NOT NULL,
    account_id    TEXT NOT NULL,
    amount        REAL NOT NULL,
    avg_price     REAL NOT NULL,
    realized_pnl  REAL NOT NULL,
    updated_at    INTEGER NOT NULL,
    PRIMARY KEY (account_id, token_id)
);

CREATE TABLE IF NOT EXISTS audit_log (
    id          TEXT PRIMARY KEY,
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   TEXT NOT NULL,
    detail      TEXT NOT NULL,
    created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity_type, entity_id, created_at);
