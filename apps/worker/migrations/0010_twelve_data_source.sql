-- Migration number: 0010   AlphaEngine G1 equity source expansion
-- 新增 Twelve Data 公开只读 demo 源；不含密钥或付费依赖，登记为 not_configured。

INSERT OR IGNORE INTO source_status (source_id, display_name, status, asset_class, updated_at) VALUES
    ('twelve_data', 'Twelve Data (public demo)', 'not_configured', 'equity', strftime('%s','now') * 1000);
