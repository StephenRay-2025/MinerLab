-- Migration number: 0003   MemeLab v0.3.0 Discovery
-- 代币与交易池发现；地址唯一键去重；游标续跑；生命周期可追踪。

CREATE TABLE IF NOT EXISTS token (
    token_id       TEXT PRIMARY KEY,
    scope          TEXT NOT NULL,
    symbol         TEXT NOT NULL,
    name           TEXT,
    mint           TEXT,
    decimals       INTEGER,
    source         TEXT NOT NULL,
    provenance     TEXT NOT NULL,
    status         TEXT NOT NULL,
    first_seen_at  INTEGER NOT NULL,
    last_seen_at   INTEGER NOT NULL,
    metadata_json  TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_token_mint ON token(mint) WHERE mint IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_token_scope ON token(scope, status);

CREATE TABLE IF NOT EXISTS pool (
    pool_id          TEXT PRIMARY KEY,
    scope            TEXT NOT NULL,
    address          TEXT NOT NULL,
    dex              TEXT NOT NULL,
    program_id       TEXT,
    base_token_id    TEXT NOT NULL,
    quote_token_id   TEXT NOT NULL,
    liquidity_usd    REAL,
    source           TEXT NOT NULL,
    provenance       TEXT NOT NULL,
    status           TEXT NOT NULL,
    first_seen_at    INTEGER NOT NULL,
    last_seen_at     INTEGER NOT NULL,
    metadata_json    TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pool_address ON pool(address, dex);
CREATE INDEX IF NOT EXISTS idx_pool_liquidity ON pool(status, liquidity_usd);
CREATE INDEX IF NOT EXISTS idx_pool_base ON pool(base_token_id);

CREATE TABLE IF NOT EXISTS token_pool (
    token_id    TEXT NOT NULL,
    pool_id     TEXT NOT NULL,
    is_primary  INTEGER NOT NULL DEFAULT 0,
    linked_at   INTEGER NOT NULL,
    PRIMARY KEY (token_id, pool_id)
);

CREATE INDEX IF NOT EXISTS idx_token_pool_pool ON token_pool(pool_id);

CREATE TABLE IF NOT EXISTS lifecycle_event (
    id           TEXT PRIMARY KEY,
    entity_type  TEXT NOT NULL,
    entity_id    TEXT NOT NULL,
    event_type   TEXT NOT NULL,
    detail       TEXT,
    observed_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lifecycle_entity ON lifecycle_event(entity_type, entity_id, observed_at);

CREATE TABLE IF NOT EXISTS discovery_cursor (
    source        TEXT PRIMARY KEY,
    cursor_type   TEXT NOT NULL,
    cursor_value  TEXT NOT NULL,
    updated_at    INTEGER NOT NULL
);
