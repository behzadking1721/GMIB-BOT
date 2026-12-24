# GMIB slice 7: ordinary-user private chat

## What changed

- Private `/start` is now a full ordinary-user menu in Persian and English:
  prices, headlines, official economic calendar, markets, add to group,
  add to channel, share, language/timezone, help, voluntary support (when
  enabled), and the admin dashboard.
- Commands:
  - `/price BTC`, `/price EUR/USD`, `/price gold`, `/price crypto`
  - `/news crypto|forex|gold|oil|economy`
  - `/calendar`
  - `/markets [crypto|forex|gold|oil|economy]`
  - `/language fa|en`
  - `/timezone Asia/Tehran`
  - `/support`, `/paysupport`, `/terms` (slice 8; see `docs/donations.md`)
  - Plain asset names such as `BTC`, `طلا`, and `EUR/USD` also work.
- Supported price assets reuse the existing report data layer:
  BTC, ETH, SOL, XRP, BNB, DOGE, ADA, LINK, AVAX, DOT;
  EUR/USD, GBP/USD, USD/JPY, calculated DXY, USD/CHF, AUD/USD, USD/CAD,
  NZD/USD; gold XAU/USD; Brent and WTI.
- Every price answer shows source, live/delayed/unavailable quality, data
  time/date, relevant delay/reference notes, required attribution, a text
  box, and market hashtags. Stale or missing values are shown as unavailable,
  never as live.
- Headlines reuse collected news, importance/recency ranking, near-duplicate
  removal, and the slice-5.2 presentation: plain headline, blank line between
  items, all items in one expandable text box, and only the cleaned source
  name as a hyperlink (`ForexLive`, never `ForexLive RSS`).
- Calendar answers read the official-calendar status/next-events mirror from
  slice 6.1. They show official previous/actual values when present and never
  invent a consensus forecast.
- Personal preferences store language, timezone, and favorite market per
  Telegram user. `/price` and `/news` without an argument use the favorite
  market; the market overview has a favorite toggle.
- There is no free-form AI and no signal/recommendation. Unknown text gets a
  short explanation plus the menu.

## Data path and privacy

`telegram-webhook` asks `worker-tick` for a `private_preview` using the
existing internal secret. That mode is internal-only and:

- never sends a Telegram message itself;
- never records a report, schedule run, alert delivery, or manual request;
- uses only active global default news sources (`owner_id IS NULL`);
- never exposes a dashboard user's personal sources to ordinary users;
- validates view, market, asset, language, and timezone before fetching.

The webhook caches formatted/structured answers briefly (prices/market
overview 60 seconds, news 120 seconds, calendar status 5 minutes). Existing
provider caches in `worker-tick` remain in place.

## Rate limits

Menu, help, language, timezone, and favorite taps are not rate-limited.
Data requests (`price`, `news`, `market`, `calendar`) atomically claim a slot
through `claim_telegram_private_request`:

- 20 data requests per Telegram user per rolling minute;
- 200 per rolling 24 hours;
- request rows older than seven days are cleaned opportunistically for that
  user.

`telegram_user_preferences` and `telegram_private_requests` have RLS enabled
and no anon/authenticated policies or grants. Only the service role used by
Edge Functions can access them.

## Groups and channels

- `/price`, `/news`, and `/calendar` in a group return one short redirect
  with a deep link into private chat, preserving the requested asset/market
  where possible. This keeps groups uncluttered.
- Ordinary members using `/start` or `/help` in a group get the same private
  redirect. Group admins keep the existing onboarding/settings behavior.
- Existing admin-only `/settings`, `/report`, `/language`, `/markets`, and
  `/timezone` group configuration is preserved. A non-admin receives the
  existing denial plus a private-chat button.
- Channel posts still cannot configure the bot or use private commands.
- Private setup and channel claim flows from slice 4 remain available:
  `/setup @channel` and `/claimchannel CODE @channel`.

## Activation order

Draft only in this PR: no migration was applied and nothing was deployed.

1. Apply only `20261224190000_telegram_private_chat.sql`.
2. Deploy `worker-tick` with `_shared/private-chat.ts` and its existing
   shared files. Preserve `verify_jwt=false` and all secrets.
3. Deploy `telegram-webhook` with `_shared/private-chat.ts` and its existing
   shared files. Preserve `verify_jwt=false`, webhook secret handling, and
   all secrets.
4. Merge the PR. No dashboard change is required for slice 7.
5. Test privately first, then in GMIB TEST 2:
   - `/start`, switch fa/en, change timezone, set a favorite market;
   - `/price BTC`, `/price EUR/USD`, `/price gold`, `/price oil`;
   - `/news crypto`, `/news forex`, `/calendar`, `/markets`;
   - group `/price BTC` as an ordinary member and as an admin;
   - group admin `/settings`, `/markets`, `/language`, `/timezone`, `/report`;
   - confirm schedules, markets, sources, report count, and alert deliveries
     did not change because of private previews.

Rollback: redeploy the previous `telegram-webhook` and `worker-tick`, then
drop `claim_telegram_private_request`, `telegram_private_requests`, and
`telegram_user_preferences` if the stored preferences are no longer needed.

## Known limits

- Forex is ECB daily reference data, not live tradable quotes; DXY is
  calculated from ECB rates and labelled as not official ICE.
- Oil is delayed daily spot data, not live futures.
- Gold has no fabricated percentage change when the provider gives no
  previous close.
- Calendar results depend on the official source paths from slice 6.1; BEA
  and EIA results still need their free API keys, and BLS results can lag.
- CoinGecko keyless access remains shared-IP and not production-grade; the
  optional Demo key and licence review from slice 5 still apply before a
  public launch.


## UX Phase A (2026-12-24)

The private main menu is five rows: Prices/News, Ask GMIB, Economic
calendar/Favorite market, Add GMIB/Help, and My settings. Add-to-group,
add-to-channel, share, and channel setup/claim guidance live under **Add
GMIB**. Language & time, favorite-market choice, voluntary support, terms,
payment support, and the admin dashboard live under **My settings**.
Subpages return to their parent page and also offer Main menu. Telegram
command menus are scoped: private users see start/price/news/ask/calendar/
support/help, ordinary group members see ask/help, and group administrators
see settings/report/ask/help. Technical commands still work when typed or
reached from help/submenus.


## UX Phase B (2026-12-24)

Tapping **Ask GMIB** (or sending bare `/ask`) stores a 15-minute pending
question state in `telegram_user_preferences.pending_ai_question_requested_at`;
the next plain private message is the question, so no command is required.
Cancel, another command, or another menu callback clears the state. AI
answers offer **Another question** and **Related headlines** while preserving
the text-box format and compact `🤖 used/total` footer.

Help is layered into prices/news/questions, add-to-group/channel, admin
help, and support/payments. Price/news/market results offer refresh, change
market, cross-view navigation, and favorite-market selection without leaving
the result page. News why buttons are one compact numbered row. Data, AI,
calendar, and rate-limit errors offer retry where safe plus back/main.
