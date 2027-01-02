-- AlphaEngine G4 个人模拟盘执行基线（ENG-1/ENG-3/ENG-5）
-- 纯模拟：无真实账户、无 API Key、无资金划转字段。

CREATE TABLE IF NOT EXISTS paper_trading_config (
  id             TEXT PRIMARY KEY CHECK (id = 'global'),
  account_id     TEXT NOT NULL,
  initial_cash   REAL NOT NULL CHECK (initial_cash > 0),
  fee_maker      REAL NOT NULL CHECK (fee_maker >= 0),
  fee_taker      REAL NOT NULL CHECK (fee_taker >= 0),
  fee_flat       REAL NOT NULL CHECK (fee_flat >= 0),
  slippage_bps   REAL NOT NULL CHECK (slippage_bps >= 0),
  evidence       TEXT NOT NULL,
  version        INTEGER NOT NULL CHECK (version > 0),
  updated_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS paper_order_event (
  id               TEXT PRIMARY KEY,
  client_order_id  TEXT NOT NULL,
  token_id         TEXT NOT NULL,
  side             TEXT NOT NULL,
  status           TEXT NOT NULL,
  reason           TEXT,
  signal_id        TEXT,
  strategy_version TEXT NOT NULL,
  created_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paper_order_event_created ON paper_order_event(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_paper_order_event_client ON paper_order_event(client_order_id);
