# Slice 5 — Report design and reliable market data

Status: draft PR only. Nothing in this document activates production by itself.

## Product shape

GMIB reports are short Telegram messages for crypto, forex, gold, and oil.
Each report has a market color square, a factual hook, key numbers in one
non-expandable Telegram quote/text box, and Source / Settings / Share buttons.
Telegram has no font-size control, so key numbers use regular weight (no
bold/code) as one compact line per asset — indicator, short name/symbol,
price, change — separated by blank lines. Common source/time/quality/note
metadata appears once below the box; only genuine per-asset exceptions stay
with that asset. All headlines sit in one expandable quote/text box with
blank lines between them; Telegram shows the first lines before expansion.
Headlines are plain text and only the source name links to the article;
trailing feed words such as RSS/Atom/Feed are stripped from displayed source
names. Reports end with three market hashtags. There is no donation button
under reports.
Normal reports target at most about 2,500 characters; the hard Telegram
safety limit remains 3,900 characters.

Persian reports do not dump long English summaries. They add a short Persian
topic label such as [کریپتو] or [اقتصاد آمریکا] and keep the linked original
headline authoritative, rather than producing mixed-language machine text. No AI summary and no
invented “why it moved” explanation is used.

## Providers, freshness, and fallback

| Market | Provider | Freshness shown | Fallback / failure behavior |
| --- | --- | --- | --- |
| Crypto | CoinGecko `/coins/markets`, one cached call for selected assets and top-100 breadth | `last_updated`; live up to 10 minutes, delayed up to 6 hours, then unavailable | Missing/stale assets are shown unavailable. Attribution: “Data provided by CoinGecko”. |
| Forex | ECB reference rates through Frankfurter range API | Daily fixing date; always delayed | Previous fixing gives factual daily change. Missing basket values make DXY unavailable. |
| Gold | Gold-API.com `/price/XAU` | `updatedAt`; live up to 5 minutes, delayed up to 24 hours, then unavailable | No invented change percentage because the free spot endpoint has no previous close. |
| Oil | U.S. EIA daily spot prices: Brent `RBRTE`, WTI `RWTC` | Observation date; always delayed | Primary EIA API when `EIA_API_KEY` is configured; otherwise public-domain EIA CSV republished by `datasets/oil-prices`. Older than 7 days is unavailable. |

### CoinGecko access note

Keyless CoinGecko access is shared-IP, dynamically limited, and not a
production-grade guarantee. The worker supports an optional
`COINGECKO_DEMO_API_KEY` secret and sends it as `x-cg-demo-api-key`.
Responses are cached in the worker isolate for 60 seconds so simultaneous
chats do not each spend a request. Before public launch, configure a Demo
key at minimum and review whether the free/Demo licence fits the final
commercial model; paid CoinGecko plans carry the commercial licence.

### Forex and DXY note

Frankfurter/ECB values are daily reference rates, not live tradable quotes.
The report says this explicitly and shows the fixing date. DXY is calculated
with the ICE formula weights from ECB reference rates and labelled
“calculated”; it is not presented as the official ICE index.

### Gold note

Gold-API.com states that spot prices update every 30 seconds, `/price` is
free/keyless with a 6-request/second limit, commercial use is permitted, and
`updatedAt` should be checked for freshness. GMIB caches for 30 seconds and
classifies freshness from `updatedAt`. The upstream providers are not named
by Gold-API.com, so this remains a provider risk to monitor.

### Oil note

EIA data is a U.S. government publication in the public domain; EIA asks for
acknowledgment with the publication/observation date. The EIA API needs a
free key. Without `EIA_API_KEY`, GMIB uses the public-domain EIA daily CSV
republished by `datasets/oil-prices`. Both routes are daily spot prices, not
live futures, and the report labels them that way.

## Assets and preferences

- Crypto default: BTC, ETH, SOL, XRP, BNB. BNB is the fifth asset because
  of its liquidity/market-cap position; DOGE and others remain selectable.
- Forex default: EUR/USD, GBP/USD, USD/JPY, calculated DXY.
- Gold/oil separation from slice 4 is preserved through
  `asset_preferences.commodities`.
- Migration `20261224160000_report_asset_preferences.sql` widens the
  `asset_preferences` CHECK so `crypto` and `forex` selections can be stored.
  Missing keys keep defaults and existing chats are not rewritten.

## News ranking

Candidate news from the chat's allowed sources is ranked by importance,
breaking flag, recency, and source quality. Near-identical headlines are
removed with token similarity, then at most five are shown. Headlines stay
plain text; only the cleaned source name links to the article, with the time
beside it. Summaries are not dumped into the message, keeping the report
scannable.

## Dashboard preview

Dashboard → Market Settings includes a clearly labelled fixture preview for
crypto, forex, gold, and oil in Persian and English. Fixture numbers are not
live prices; they exist so design can be judged before activation.

## Activation order after approval

1. Review the dashboard fixture previews and sample texts.
2. Optionally configure `COINGECKO_DEMO_API_KEY` and `EIA_API_KEY` secrets.
   Never commit or paste secret values into chat/GitHub.
3. Apply only `20261224160000_report_asset_preferences.sql`.
4. Deploy `worker-tick` with:
   - `worker-tick/index.ts`
   - `worker-tick/report-format.ts`
   - `worker-tick/timezone.ts`
   - `_shared/market-data.ts`
   - existing shared imports used by worker-tick
5. Merge the PR so the dashboard preview reaches production.
6. Send manual test reports only to GMIB Test / GMIB TEST 2 and verify:
   - crypto assets, breadth, source/time, and CoinGecko attribution;
   - forex delayed/reference wording and calculated-DXY label;
   - gold freshness from `updatedAt`;
   - Brent/WTI observation dates and EIA attribution;
   - headline ranking/dedupe and Persian readability;
   - Source / Settings / Share buttons and no donation button;
   - existing schedules remain unchanged.

## Rollback

Redeploy the previous `worker-tick` and dashboard. The widened
`asset_preferences` CHECK can remain harmlessly. Restoring the old CHECK
requires removing `crypto`/`forex` preference keys first, so do not automate
that rollback.


## Market holiday guard (UX Phase A, 2026-12-24)

Forex, gold, oil, and combined gold/oil reports show **«بازار تعطیل است؛
قیمت آخرین بسته‌شدن»** / **“Market closed; last closing price”** for the
Christmas and New Year closures, including observed Friday/Monday shifts.
The closure window is defined in UTC (from 22:00 UTC the previous day through
the holiday date) so Tehran, London, and New York chats agree on market
state; the chat timezone only formats displayed times. Any live quality is
downgraded to delayed during the closure. Forex and oil banners clarify that
the change compares the last reference/daily observation with the previous
one, not today's movement. Crypto remains normal. Dashboard fixture previews
explicitly opt out so illustrative data never acquires a real holiday label.
