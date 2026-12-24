# Slice 6 — breaking news, economic calendar, sharp moves

Status: slice 6 was merged/activated separately. Slice 6.1 adds the
official free calendar provider; see docs/official-economic-calendar.md.
That follow-up is draft-only until its own activation is approved.

## What alerts, and what never does

Breaking alerts are re-scored in `worker-tick` with
`assessBreakingNews` (`supabase/functions/_shared/alerts.ts`), regardless
of the collector's stored `is_breaking` flag:

- Holiday/market-closure items, previews/opinion, and routine corporate
  items are suppressed.
- A hack alerts only for a major venue (Binance/Coinbase/Kraken/Bybit/
  OKX/Tether/Circle) or a very large stated loss. Minor protocol hacks
  stay ordinary report news and are also demoted in report ranking.
- Strong signals: central-bank rate decisions/surprises, major macro
  releases (NFP/CPI/PCE), geopolitical shocks, OPEC supply changes,
  large stated market moves, major regulation/ETF decisions, major
  exchange distress, systemic default/collapse, trading halts.
- News older than 3 hours, undated, or future-dated never alerts.
- Relevance is per chat: enabled markets, gold/oil asset selection,
  the chat's selected news sources (defaults or explicit), and language
  (Persian items do not alert English chats; English headlines may alert
  Persian chats, matching report behavior).

Anti-spam defaults (dashboard-editable per chat): breaking max 3/day
with 60-minute cooldown; calendar max 6/day; sharp moves max 3/day with
4-hour per-asset cooldown; quiet hours 23:00–07:00 chat-local, with
critical alerts bypassing quiet hours unless disabled. Skipped alerts
are recorded as `skipped` with the reason, so they are not re-evaluated
every minute and the dashboard history explains them.

## Delivery ledger and pinning

`news_deliveries` is adopted in place by
`20261224170000_breaking_calendar_alerts.sql`: `news_item_id` becomes
nullable, `alert_kind` + `dedupe_key` are added, and a unique
`(chat_id, dedupe_key)` index is the dedupe boundary for breaking,
calendar (per event + phase), and sharp-move (per asset + hour) alerts.
Dashboard users can SELECT deliveries only for chats they administer
(main admin: all); only `service_role` writes.

Pinning is opt-in per chat, default **off**, and only for critical
alerts. The bot needs pin permission; failure is recorded as
`pin_failed` and never fails the delivered alert. Successful pins are
automatically unpinned after 6 hours by the tick; unpin failure is
recorded as `unpin_failed`.

## Economic calendar: lawful provider gate

Slice 6 originally had no active provider by default. Slice 6.1 makes
the official agency/central-bank provider the default (no forecast), while
no unlawful feed is enabled:

- `GMIB_CALENDAR_PROVIDER=licensed-api` + `GMIB_CALENDAR_API_URL` +
  `GMIB_CALENDAR_API_KEY`: supported route. The endpoint must return
  `{events:[{title,currency,impact,starts_at,forecast,previous,actual,url,source}]}`.
  Only this route supports result alerts (actual vs forecast/previous),
  because it can supply actuals. Cache TTL 15 minutes.
- Forex Factory weekly export: only with the operator's explicit
  consent assertion (`GMIB_FF_CALENDAR_ENABLED=true`, as before, or
  `GMIB_CALENDAR_PROVIDER=forex-factory-consented` +
  `GMIB_CALENDAR_CONSENT_CONFIRMED=true`). Forex Factory has no
  developer API and its Notices prohibit redistributing calendar
  content without prior written consent. The weekly export also has no
  actual values, so result alerts cannot fire from it. Cache TTL 6h.
- Otherwise calendar alerts are safely inactive and the dashboard shows
  the reason from `calendar_provider_status`.

Warnings: 30 minutes before major (high-impact) events; 15 minutes
only for very important events (NFP, rate decisions/FOMC, USD CPI/PCE/
GDP). Results: after release, only when the provider supplies an
actual value — never fabricated. USD major events are relevant to
crypto/forex/commodities/economy chats; other currencies require
forex/economy; crude inventories require commodities + oil selected.

Provider candidates to evaluate for a licence before activation
(not integrated or endorsed here): FCS API economic calendar,
Finance Calendar, Economy API, Algovex. Verify redistribution rights
for Telegram group/channel publication, actual-value latency, and
forecast provenance in writing before configuring any of them.

## Sharp moves

Thresholds in about one hour: BTC 3%, gold 1%, Brent/WTI 2%.
Detection requires two timestamped observations (fresh current price
within 10 minutes + baseline within 15 minutes of one hour earlier);
stale or daily data can never alert and no baseline is invented.

- BTC: sampled every 5 minutes from CoinGecko (attribution shown;
  Demo key/commercial licence review still recommended before public
  release, as in slice 5).
- Gold: sampled every 5 minutes from Gold-API.com when its timestamp
  is live. Upstream provenance remains a documented risk.
- Brent/WTI: the free EIA series is daily/delayed and is deliberately
  **not** sampled as intraday. Oil alerts activate only with a licensed
  intraday endpoint: `GMIB_SHARP_PRICE_URL` + `GMIB_SHARP_PRICE_API_KEY`
  returning `[{asset:"BRENT"|"WTI",price,observed_at,source,source_url}]`
  (BTC/GOLD rows are also accepted). Until then oil sharp alerts are
  inactive by design rather than approximated from daily data.

Samples live in `alert_price_observations` (service-role only).

## Message format

Banner line with market square and severity icon, one Telegram text box,
normal-text headline, only the source name as hyperlink (feed words like RSS
are stripped), chat-timezone time, GMIB footer, and kind-specific hashtags:
breaking uses `#خبر_فوری`, calendar uses `#تقویم_اقتصادی`, and sharp moves
use `#حرکت_بازار`. No donation prompt.

Phase B action buttons are URL/deep-link buttons: breaking offers the news
source and, for global default sources only, private “Why it matters?”;
calendar offers the full private calendar and official source; sharp moves
offer the current private price and related headlines. Personal-source
breaking alerts never expose a private why link that could bypass source
selection.

## Activation order (separate approval required)

1. Apply only `20261224170000_breaking_calendar_alerts.sql`.
2. Deploy `worker-tick` (alert engine) and `telegram-webhook`
   (settings summary/toggles), preserving `verify_jwt=false` and secrets.
3. Merge/deploy the dashboard (alert settings/status/history).
4. Verify schedules/markets unchanged; confirm calendar status shows
   inactive until a lawful provider is configured.
5. Test in GMIB TEST 2 only: breaking eligibility with a real major
   headline, quiet-hours/cap behavior, pin opt-in + permission failure,
   and sharp-move sampling over at least one hour. Do not fabricate a
   market move or calendar actual for testing.
6. Configure a calendar provider only after licence/consent is confirmed.

## Risks

- RSS headline scoring is heuristic: it can miss a real event phrased
  unusually, or alert on a strong headline that later proves minor.
  Caps/cooldown/quiet hours bound the damage; tune thresholds from the
  delivery history.
- CoinGecko keyless limits and Gold-API provenance (see slice 5 docs).
- Oil and calendar-result alerts are intentionally inactive until
  licensed intraday/calendar feeds are configured.
- Pinning needs bot admin rights in each chat; channels/groups without
  them record `pin_failed` and keep the message unpinned.
