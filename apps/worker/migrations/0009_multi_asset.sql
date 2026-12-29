-- Migration number: 0009   AlphaEngine G1 Multi-Asset (ADR-0011)
-- 多资产扩展：为行情与调用记录补资产类别维度、登记新增只读数据源、新增合约规格表。
-- 仅增量 ALTER/CREATE，不改写或删除历史数据；不含任何密钥/账户凭证。

ALTER TABLE market_ticker ADD COLUMN asset_class TEXT NOT NULL DEFAULT 'crypto_spot';
ALTER TABLE ohlcv_candle ADD COLUMN asset_class TEXT NOT NULL DEFAULT 'crypto_spot';
ALTER TABLE orderbook_snapshot ADD COLUMN asset_class TEXT NOT NULL DEFAULT 'crypto_spot';
ALTER TABLE trade_sample ADD COLUMN asset_class TEXT NOT NULL DEFAULT 'crypto_spot';
ALTER TABLE provider_call_log ADD COLUMN asset_class TEXT NOT NULL DEFAULT 'crypto_spot';
ALTER TABLE source_status ADD COLUMN asset_class TEXT NOT NULL DEFAULT 'crypto_spot';

CREATE INDEX IF NOT EXISTS idx_ticker_asset_symbol_ts ON market_ticker(asset_class, symbol, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_call_asset_source_observed ON provider_call_log(asset_class, source, observed_at DESC);

-- 新增 8 个只读源统一登记为 not_configured，绝不伪装为已连接。
INSERT OR IGNORE INTO source_status (source_id, display_name, status, asset_class, updated_at) VALUES
    ('binance_futures', 'Binance Futures', 'not_configured', 'crypto_perp', strftime('%s','now') * 1000),
    ('bitget_futures',  'Bitget Futures',  'not_configured', 'crypto_perp', strftime('%s','now') * 1000),
    ('yahoo_finance',   'Yahoo Finance',   'not_configured', 'equity',      strftime('%s','now') * 1000),
    ('cnbc_quote',      'CNBC Quote',      'not_configured', 'equity',      strftime('%s','now') * 1000),
    ('deribit',         'Deribit',         'not_configured', 'derivative',  strftime('%s','now') * 1000),
    ('okx_options',     'OKX Options',     'not_configured', 'derivative',  strftime('%s','now') * 1000),
    ('gateio',          'Gate.io',         'not_configured', 'crypto_spot', strftime('%s','now') * 1000),
    ('mexc',            'MEXC',            'not_configured', 'crypto_spot', strftime('%s','now') * 1000);

-- 金融工具规格：合约乘数、最小变动价位、到期/行权与合规审查标记。
CREATE TABLE IF NOT EXISTS instrument_spec (
    symbol                   TEXT NOT NULL,
    asset_class              TEXT NOT NULL,
    base                     TEXT NOT NULL,
    quote                    TEXT NOT NULL,
    expiry                   TEXT,
    strike                   REAL,
    option_type              TEXT,
    contract_multiplier      REAL,
    tick_size                REAL,
    settlement_currency      TEXT,
    requires_compliance_review INTEGER NOT NULL DEFAULT 0,
    updated_at               INTEGER NOT NULL,
    PRIMARY KEY (symbol, asset_class)
);

CREATE INDEX IF NOT EXISTS idx_instrument_class ON instrument_spec(asset_class, symbol);
