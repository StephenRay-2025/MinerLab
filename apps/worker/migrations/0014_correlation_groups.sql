-- Migration number: 0014   Explicit portfolio correlation groups (ADR-0013 addendum)
-- 相关性组由显式配置与证据驱动，不自动推断或臆造资产相关性。

CREATE TABLE IF NOT EXISTS portfolio_correlation_group (
    token_id    TEXT PRIMARY KEY,
    group_id    TEXT NOT NULL,
    evidence    TEXT NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_corr_group ON portfolio_correlation_group(group_id);
