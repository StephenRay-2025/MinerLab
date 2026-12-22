-- Migration number: 0002   MemeLab v0.2.0 Market Data
-- 统一行情与 Provider 调用记录；只存公共只读数据，无账户/交易信息。

CREATE TABLE IF NOT EXISTS market_ticker (
    id            TEXT PRIMARY KEY,
    symbol        TEXT NOT NULL,
    source        TEXT NOT NULL,
    timestamp     INTEGER NOT NULL,
    open          REAL,
    high          REAL,
    low           REAL,
    close         REAL,
    last          REAL NOT NULL,
    volume        REAL,
    quote_volume  REAL,
    bid           REAL,
    ask           REAL,
    quality       TEXT NOT NULL,
    raw           TEXT,
    observed_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ticker_symbol_ts ON market_ticker(symbol, source, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_ticker_observed ON market_ticker(source, observed_at DESC);

CREATE TABLE IF NOT EXISTS ohlcv_candle (
    id           TEXT PRIMARY KEY,
    symbol       TEXT NOT NULL,
    source       TEXT NOT NULL,
    timeframe    TEXT NOT NULL,
    ts           INTEGER NOT NULL,
    o            REAL NOT NULL,
    h            REAL NOT NULL,
    l            REAL NOT NULL,
    c            REAL NOT NULL,
    v            REAL NOT NULL,
    quality      TEXT NOT NULL,
    observed_at  INTEGER NOT NULL,
    UNIQUE(symbol, source, timeframe, ts)
);

CREATE INDEX IF NOT EXISTS idx_ohlcv_lookup ON ohlcv_candle(symbol, source, timeframe, ts DESC);

CREATE TABLE IF NOT EXISTS orderbook_snapshot (
    id           TEXT PRIMARY KEY,
    symbol       TEXT NOT NULL,
    source       TEXT NOT NULL,
    timestamp    INTEGER NOT NULL,
    bids_json    TEXT NOT NULL,
    asks_json    TEXT NOT NULL,
    quality      TEXT NOT NULL,
    observed_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orderbook_lookup ON orderbook_snapshot(symbol, source, timestamp DESC);

CREATE TABLE IF NOT EXISTS trade_sample (
    id           TEXT PRIMARY KEY,
    symbol       TEXT NOT NULL,
    source       TEXT NOT NULL,
    trade_id     TEXT NOT NULL,
    price        REAL NOT NULL,
    amount       REAL NOT NULL,
    side         TEXT NOT NULL,
    timestamp    INTEGER NOT NULL,
    quality      TEXT NOT NULL,
    observed_at  INTEGER NOT NULL,
    UNIQUE(source, trade_id)
);

CREATE INDEX IF NOT EXISTS idx_trade_lookup ON trade_sample(symbol, source, timestamp DESC);

CREATE TABLE IF NOT EXISTS provider_call_log (
    id            TEXT PRIMARY KEY,
    source        TEXT NOT NULL,
    method        TEXT NOT NULL,
    symbol        TEXT,
    cost          INTEGER NOT NULL,
    status        TEXT NOT NULL,
    error_code    TEXT,
    duration_ms   INTEGER NOT NULL,
    observed_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_call_source_observed ON provider_call_log(source, observed_at DESC);
