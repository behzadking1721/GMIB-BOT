# Slice 6.1 — official free economic calendar

Status: draft PR only. No migration, deploy, merge, production change, or
Telegram send is performed by this slice until activation is separately
approved.

## Default provider

`GMIB_CALENDAR_PROVIDER` now defaults to `official`. Set it to `none` to
disable calendar alerts. The consented Forex Factory and licensed-API routes
from slice 6 remain available only when explicitly selected; Forex Factory is
never enabled merely because this code exists.

The official provider builds canonical events only from agency/central-bank
schedules, assigns GMIB's own impact taxonomy, and never shows a consensus
forecast. Previous/actual values come only from the publishing agency.
Warnings fire 30 minutes before major events and 15 minutes before very
important events (FOMC/ECB decisions, NFP, CPI, PCE, advance GDP). Result
alerts fire only with an official actual value. Existing slice-6 caps, quiet
hours, per-chat relevance, pin opt-in, and `(chat_id, dedupe_key)` delivery
ledger apply unchanged.

## Sources, paths, and result status

| Source | Schedule path | Result path | Key |
|---|---|---|---|
| Federal Reserve | FOMC meeting calendar; decision 14:00 ET on day 2 | Monetary-policy RSS + official statement target range | none |
| BLS | Official ICS release calendar (`bls.ics`) | Public Data API series for payrolls/unemployment/CPI/JOLTS | optional `BLS_API_KEY` |
| BEA | Official release schedule, current + next year | BEA Data API NIPA GDP/PCE tables | required free `BEA_API_KEY` UserID for results |
| ECB | Governing Council calendar, monetary-policy Day 2 at 14:15 Europe/Berlin | Official press RSS + decision release deposit-facility rate | none |
| Census Bureau | Economic-indicator schedule page (retail/housing) | **Unverified in this slice: warning only, no result alert** | `CENSUS_API_KEY` documented for future verified path |
| EIA | Weekly Petroleum Status standard Wednesday 10:30 ET schedule + official holiday exceptions | API v2 weekly commercial crude stocks (`WCESTUS1`) change | required free `EIA_API_KEY` for results |

Canonical events: FOMC and ECB rate decisions; BLS Employment Situation
(NFP + unemployment), CPI, PPI, JOLTS; BEA GDP and PCE; Census retail sales
and housing starts; EIA crude-oil inventories. Titles are Persian/English.
Telegram messages use one text box, plain event title, only the official
source name as hyperlink (feed words such as RSS stripped), chat timezone,
GMIB impact, official previous/actual when available, and hashtags.

### Deliberately warning-only / delayed paths

- **BLS API lag:** BLS states API retrieval lags publication by one day.
  GMIB therefore does not pretend to have a release-second BLS result. The
  result phase stays open for 72 hours and fires once, per chat, when the API
  period appears. The dashboard/message label this delay.
- **BLS PPI:** schedule/warning is active; the exact result series/path was
  not verified in this slice, so PPI result alerts are disabled safely.
- **Census:** schedule/warning parsing is active when the official page
  yields retail/housing rows; the result API path was not verified, so Census
  result alerts are disabled safely.
- **BEA/EIA without keys:** warnings remain active; results stay inactive and
  the dashboard shows `key-required`. No value is fabricated.
- **Partial source failure:** one agency failing does not disable the others.
  If a refresh yields no events, the last cached official calendar is reused
  for future warnings; result alerts still require an official actual in the
  cached payload.

## Terms and notices

- Federal Reserve Board material is generally public domain with citation;
  do not use Board seals/logos.
- BLS material is public domain with citation; do not use the BLS emblem.
- ECB information may be used with accurate reproduction and citation;
  GMIB translations/classifications are stated as GMIB's.
- EIA data may be used/distributed with acknowledgment; do not use the EIA
  logo without consent. Check series-level notes before expanding beyond
  commercial crude stocks.
- Required dashboard notices are stored in `calendar_provider_status.notices`
  and shown in the dashboard:
  - “This product uses the Bureau of Economic Analysis (BEA) Data API but is
    not endorsed or certified by BEA.”
  - “This product uses the Census Bureau Data API but is not endorsed or
    certified by the Census Bureau.”
- Forex Factory calendar content, impact ratings, and forecasts are not
  copied or redistributed without prior written consent.

Official references:

- BLS calendar/API: https://www.bls.gov/schedule/news_release/bls.ics and
  https://www.bls.gov/developers/
- BEA schedule/API: https://bea.gov/news/schedule/full and
  https://apps.bea.gov/api/_pdf/bea_web_service_api_user_guide.pdf
- Federal Reserve: https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
  and https://www.federalreserve.gov/feeds/press_monetary.xml
- ECB: https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html
  and https://www.ecb.europa.eu/rss/press.html
- Census: https://www.census.gov/economic-indicators/calendar-listview.html
  and https://www.census.gov/data/developers/about/terms-of-service.html
- EIA: https://www.eia.gov/petroleum/supply/weekly/schedule.php and
  https://www.eia.gov/opendata/

## Keys (free; set as Supabase Edge Function secrets, never in chat/code)

1. `BLS_API_KEY` — optional. Register at BLS developers/registration page.
   Keyless API quota is small; a key raises limits.
2. `BEA_API_KEY` — required only for GDP/PCE results. Register for a free
   36-character BEA API UserID and activate it from BEA's email link.
3. `EIA_API_KEY` — required only for crude-inventory results. Register at
   EIA Open Data; the key is emailed.
4. `CENSUS_API_KEY` — not used for results yet; obtain only when the Census
   result path is verified in a follow-up.
5. Leave `GMIB_CALENDAR_PROVIDER` unset for official, or set `official`.
   Do not set Forex Factory consent flags unless written consent exists.

## Dashboard

Chats → Alerts shows provider status, per-source schedule/result state,
next official events, result status, and required notices. Data comes from
`calendar_provider_status` (`next_events`, `source_status`, `notices`, added
by `20261224180000_official_calendar.sql`); authenticated users can read it,
only `service_role` writes it.

## Activation order (separate approval required)

1. Apply only `20261224180000_official_calendar.sql`.
2. Set optional free keys above as Edge Function secrets (values never in
   chat, code, or logs).
3. Deploy only `worker-tick`, preserving `verify_jwt=false` and existing
   secrets. (`telegram-webhook` is unchanged in this slice.)
4. Merge/deploy the dashboard.
5. Verify schedules/markets unchanged; dashboard shows official sources,
   next events, key-required/unverified states, and notices.
6. Test in GMIB TEST 2 only around a real upcoming event. Do not fabricate
   an actual value. Confirm one warning30, warning15 only if very important,
   one result after the official value appears, and no duplicate on later
   ticks.

## Risks

- Agency HTML schedules can change format; parsers are fixture-tested and
  partial-fail per source, but format drift can make a source unavailable
  until updated. The dashboard source status makes this visible.
- BEA NIPA table/line selection and Census result path need live-key
  verification during activation; until then BEA results depend on the key
  and Census/PPI remain warning-only.
- BLS result alerts are intentionally delayed by the API lag.
- Official previous values can revise; GMIB shows the agency value available
  at fetch time and links the official source.
