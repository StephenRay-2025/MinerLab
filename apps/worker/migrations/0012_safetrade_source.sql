-- Migration number: 0012   SafeTrade read-only spot source for PRL/PEARL and QUANTUS
-- 新增 SafeTrade 公开 REST 只读源；不含密钥或付费依赖，登记为 not_configured。

INSERT OR IGNORE INTO source_status (source_id, display_name, status, asset_class, updated_at) VALUES
    ('safetrade', 'SafeTrade', 'not_configured', 'crypto_spot', strftime('%s','now') * 1000);
