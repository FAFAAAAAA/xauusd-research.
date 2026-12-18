-- Missing foreign-key & cascade indexes identified in full Postgres audit (18 Dec 2026).
-- Prevents per-row sequential scans during backtest_sessions deletion and accelerates latestCandle().

create index if not exists idx_simulated_trades_entry_event_id
  on simulated_trades (entry_event_id)
  where entry_event_id is not null;

create index if not exists idx_market_events_backtest_session_id
  on market_events (backtest_session_id)
  where backtest_session_id is not null;

create index if not exists idx_telegram_delivery_logs_market_event_id
  on telegram_delivery_logs (market_event_id)
  where market_event_id is not null;

create index if not exists idx_tradingview_webhook_logs_market_event_id
  on tradingview_webhook_logs (market_event_id)
  where market_event_id is not null;

create index if not exists idx_event_news_links_market_event_id
  on event_news_links (market_event_id);

create index if not exists idx_historical_candles_open_time_desc
  on historical_candles (open_time desc);
