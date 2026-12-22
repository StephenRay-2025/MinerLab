-- Migration number: 0007   MemeLab v0.8.0 Backtesting
-- 纯历史回测：运行记录、成交明细、资金曲线、报告 JSON。无真实交易表/密钥字段。

CREATE TABLE IF NOT EXISTS backtest_run (
    run_id           TEXT PRIMARY KEY,
    symbol           TEXT NOT NULL,
    source           TEXT NOT NULL,
    scope            TEXT NOT NULL,
    interval         TEXT NOT NULL,
    start_ts         INTEGER NOT NULL,
    end_ts           INTEGER NOT NULL,
    strategy_version TEXT NOT NULL,
    engine_version   TEXT NOT NULL,
    status           TEXT NOT NULL,
    config_json      TEXT NOT NULL,
    candle_count     INTEGER NOT NULL,
    created_at       INTEGER NOT NULL,
    completed_at     INTEGER
);

CREATE INDEX IF NOT EXISTS idx_backtest_run_created ON backtest_run(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_backtest_run_symbol ON backtest_run(symbol, source, interval, created_at DESC);

CREATE TABLE IF NOT EXISTS backtest_trade (
    trade_id         TEXT PRIMARY KEY,
    run_id           TEXT NOT NULL,
    symbol           TEXT NOT NULL,
    source           TEXT NOT NULL,
    side             TEXT NOT NULL,
    signal_ts        INTEGER NOT NULL,
    ts               INTEGER NOT NULL,
    price            REAL NOT NULL,
    amount           REAL NOT NULL,
    fee              REAL NOT NULL,
    status           TEXT NOT NULL,
    realized_pnl     REAL NOT NULL,
    holding_ms       REAL,
    cash_after       REAL NOT NULL,
    position_after   REAL NOT NULL,
    avg_price_after  REAL NOT NULL,
    reason           TEXT,
    seq              INTEGER NOT NULL,
    UNIQUE(run_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_backtest_trade_run ON backtest_trade(run_id, ts ASC, seq ASC);

CREATE TABLE IF NOT EXISTS equity_curve (
    run_id           TEXT NOT NULL,
    ts               INTEGER NOT NULL,
    seq              INTEGER NOT NULL,
    equity           REAL NOT NULL,
    cash             REAL NOT NULL,
    position_amount  REAL NOT NULL,
    price            REAL NOT NULL,
    drawdown_pct     REAL NOT NULL,
    PRIMARY KEY (run_id, ts)
);

CREATE INDEX IF NOT EXISTS idx_equity_curve_run ON equity_curve(run_id, ts ASC);

CREATE TABLE IF NOT EXISTS backtest_report (
    run_id           TEXT PRIMARY KEY,
    report_json      TEXT NOT NULL,
    metrics_json     TEXT NOT NULL,
    coverage_json    TEXT NOT NULL,
    created_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_backtest_report_created ON backtest_report(created_at DESC);
