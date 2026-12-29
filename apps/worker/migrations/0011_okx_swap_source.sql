-- Migration number: 0011   AlphaEngine G1 perpetual source expansion
-- 新增 OKX USDT-M 永续合约只读源；不含密钥或付费依赖，登记为 not_configured。

INSERT OR IGNORE INTO source_status (source_id, display_name, status, asset_class, updated_at) VALUES
    ('okx_swap', 'OKX USDT-M Swap', 'not_configured', 'crypto_perp', strftime('%s','now') * 1000);
