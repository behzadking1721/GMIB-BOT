/*
# Seed news sources registry and default app settings

1. Purpose
Populate the source registry with known free public financial news feeds
and public market data APIs (status colors per spec), plus default global
app settings.

2. Data
- news_sources: CoinDesk, Cointelegraph, Decrypt (crypto), Reuters/Al Jazeera
  world RSS (general/economy), Frankfurter + CoinGecko + open.er-api +
  gold-api as registry entries for market data APIs.
- app_settings: default language, breaking news threshold, donation text.

3. Security
- No RLS changes; rows follow existing policies.

4. Notes
- Insert is idempotent using ON CONFLICT (name).
*/

INSERT INTO news_sources (name, category, kind, website, docs_url, status, free, api_key_required, rate_limit_per_hour, update_frequency, reliability, commercial_use_ok, geo_availability)
VALUES
  ('CoinDesk RSS', 'crypto', 'rss', 'https://www.coindesk.com/arc/outboundfeeds/rss/', NULL, 'green', true, false, NULL, 'continuous', 4, true, 'global'),
  ('Cointelegraph RSS', 'crypto', 'rss', 'https://cointelegraph.com/rss', NULL, 'green', true, false, NULL, 'continuous', 4, true, 'global'),
  ('Decrypt RSS', 'crypto', 'rss', 'https://decrypt.co/feed', NULL, 'green', true, false, NULL, 'continuous', 4, true, 'global'),
  ('Investing.com Forex RSS', 'forex', 'rss', 'https://www.investing.com/rss/news_1.rss', NULL, 'yellow', true, false, NULL, 'continuous', 3, true, 'global'),
  ('ForexLive RSS', 'forex', 'rss', 'https://www.forexlive.com/feed/news', NULL, 'green', true, false, NULL, 'continuous', 4, true, 'global'),
  ('Reuters World RSS', 'economy', 'rss', 'https://feeds.reuters.com/reuters/worldNews', NULL, 'orange', true, false, NULL, 'continuous', 4, true, 'global'),
  ('Al Jazeera Economy RSS', 'economy', 'rss', 'https://www.aljazeera.com/xml/rss/all.xml', NULL, 'green', true, false, NULL, 'continuous', 4, true, 'global'),
  ('CNBC Economy RSS', 'economy', 'rss', 'https://www.cnbc.com/id/10001147/device/rss/rss.html', NULL, 'green', true, false, NULL, 'continuous', 4, true, 'global'),
  ('Investing.com Commodities RSS', 'commodities', 'rss', 'https://www.investing.com/rss/news_11.rss', NULL, 'yellow', true, false, NULL, 'continuous', 3, true, 'global'),
  ('CoinGecko API', 'crypto', 'api', 'https://api.coingecko.com/api/v3', 'https://www.coingecko.com/en/api', 'yellow', true, false, 30, 'per minute', 5, true, 'global'),
  ('Frankfurter FX API', 'forex', 'api', 'https://api.frankfurter.app', 'https://www.frankfurter.app/docs', 'green', true, false, NULL, 'daily', 4, true, 'global'),
  ('open.er-api Exchange Rates', 'iranian', 'api', 'https://open.er-api.com/v6/latest/USD', 'https://exchange-rates.abstractapi.com', 'yellow', true, false, NULL, 'daily', 3, true, 'global'),
  ('gold-api Metal Prices', 'commodities', 'api', 'https://api.gold-api.com', NULL, 'yellow', true, false, NULL, 'minutes', 3, true, 'global'),
  ('Tehran Stock Exchange (TSETMC)', 'iranian', 'scrape', 'http://www.tsetmc.com', NULL, 'orange', true, false, NULL, 'irregular', 2, false, 'iran')
ON CONFLICT (name) DO NOTHING;

INSERT INTO app_settings (key, value)
VALUES
  ('default_language', '"fa"'::jsonb),
  ('breaking_news_min_importance', '5'::jsonb),
  ('donation_text_fa', '"اگر GMIB برای شما مفید است، می‌توانید از طریق Telegram Stars حمایت کنید. حمایت هیچ ویژگی اضافه‌ای باز نمی‌کند."'::jsonb),
  ('donation_text_en', '"If GMIB is useful to you, you can support it via Telegram Stars. Donations do not unlock any features."'::jsonb)
ON CONFLICT (key) DO NOTHING;
