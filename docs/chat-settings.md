# Per-chat settings and manual test reports (multi-user slice 3)

Each connected chat is configured in one place — dashboard **Groups &
Channels** — and the same fields are read by the Telegram `/settings`
menu and by `worker-tick`. Group admins only see and change chats linked
to their account (RLS from slices 1–2); the main admin sees all chats.

## Settings semantics

- **Chat active** — master switch. An inactive chat receives no scheduled
  or manual reports.
- **Report language** — `fa` or `en`.
- **Timezone** — IANA name (searchable picker in the dashboard,
  `/timezone Asia/Tehran` in Telegram). Schedule times are wall-clock
  times in this zone. The database rejects unknown zone names.
- **Markets** — which report types the chat wants
  (`crypto`, `forex`, `stocks`, `iranian`, `economy`, `commodities`).
- **Daily schedule per market** — enabled flag + `HH:MM` time. A scheduled
  report is sent only when the chat is active **and** the market **and**
  its schedule are enabled. Turning a market off disables its schedule;
  turning a schedule on enables its market, in both the dashboard and
  Telegram, so the two switches cannot contradict each other. The worker
  still double-checks, so a contradictory row never sends.
- **Next run** — computed from the schedule time and chat timezone and
  shown in the dashboard; `schedules.next_run_at` is refreshed on save and
  after each delivered run.
- **Breaking news** — per-chat toggle. Donations are private-chat only and
  are never added as a banner/button under reports; see `docs/donations.md`.
- **News sources** — summary of the slice-2 selection (defaults vs
  explicit), a link to **News Sources**, and reset-to-defaults. Selection
  itself is still edited on the sources page.

The **Publication Schedules** page is an overview of the same schedule
rows for the account's chats, with the same toggles and next-run display;
it no longer claims times are UTC and cannot create an enabled schedule
without the market semantics above.

## Manual test reports

- Dashboard: pick one **enabled** market, confirm the destination chat,
  send. Available to the main admin and to group admins linked to that
  chat — not only the main admin.
- `worker-tick` verifies the bearer JWT, then checks `chat_admins`
  membership for the exact `chat_db_id` (main admin bypasses membership).
  A non-member gets `403` whether or not the chat exists. Bearer requests
  must name one enabled `report_type`; arbitrary chats and markets are
  rejected, as are inactive chats (`409`).
- Rate limit is server-side and atomic (`claim_manual_report` RPC):
  **1 manual report per chat per 5 minutes, 10 per rolling 24 hours**,
  counting claimed/failed attempts too. Denials return `429` with
  `retry_after_seconds`. Telegram `/report` (internal secret, all enabled
  markets) shares the same per-chat limit.
- History is distinct: `reports.trigger_kind` is `manual` or `scheduled`
  (pre-slice-3 rows are `unknown`), and each manual attempt is recorded in
  `manual_report_requests`. Manual sends never touch the
  `gmib_schedule_runs` ledger, so scheduled dedupe is unaffected.
- Demo mode creates a local preview only; read-only preview disables
  sending and all setting changes.

## Validation

Database-enforced (migration `20261224140000_chat_settings_manual_reports.sql`):
`enabled_markets` must be a JSON array of known markets, timezone must be
a known IANA name, `time_of_day` must be `HH:MM`. Language and
`report_type` checks already existed. The same rules are mirrored in
`supabase/functions/_shared/chat-settings.ts` for the dashboard, webhook,
worker, and tests.

## Activation order

1. Apply exactly `supabase/migrations/20261224140000_chat_settings_manual_reports.sql`
   (only on the project owner's explicit instruction).
2. Deploy `worker-tick` and `telegram-webhook` with
   `supabase/functions/_shared/chat-settings.ts`, keeping `verify_jwt=false`.
3. Merge the dashboard PR (Cloudflare Workers Builds deploys it).

The dashboard must not go live before the worker: the old worker ignores
`report_type`, sends every enabled market, and rejects group admins.
Until the migration is applied, the new worker's manual path fails closed
(`503`) while scheduled reports keep working; apply the migration first
to avoid that window.

## Test after activation

1. GMIB Test: confirm crypto schedule still shows next run 07:30
   Asia/Tehran and nothing was enabled or disabled by activation.
2. Change timezone and back; next-run display follows the zone.
3. Toggle a market off/on and confirm its schedule follows.
4. Send one manual crypto test report to GMIB TEST 2 (enable crypto there
   first if needed); confirm delivery, `trigger_kind='manual'`, and that
   an immediate second attempt is rate-limited.
5. With a second account linked to one chat, confirm settings and manual
   reports work for that chat and are denied for other chats.

## Rollback

Revert the dashboard PR and redeploy the previous `worker-tick` /
`telegram-webhook`. The migration is additive; optionally drop
`manual_report_requests`, `claim_manual_report`, the validation
trigger/constraints, and `reports.trigger_kind`. Settings written under
slice 3 remain valid under the old schema. No schedule or source data is
changed by activation itself.

## Design system (dashboard + Telegram)

One identity per market section, shared by the dashboard and Telegram
reports (`MARKET_IDENTITY` in `supabase/functions/_shared/chat-settings.ts`,
mirrored in `lib/market-theme.ts` and the report formatter):

| Market | Telegram | Dashboard accent |
| --- | --- | --- |
| Crypto | 🟧 ₿ | `#fb923c` orange |
| Forex | 🟦 💱 | `#38bdf8` blue |
| Stocks | 🟩 📈 | `#4ade80` green |
| Iranian | 🟩 🇮🇷 | `#2dd4bf` turquoise |
| Economy | 🟪 🌍 | `#c084fc` purple |
| Commodities | 🟨 🥇 | `#facc15` gold |

Telegram text has no font colors, so reports use the color square + icon;
the dashboard uses the same hex tokens for chips, card accents, and the
overview legend. Dashboard base is deep navy with a violet primary,
visible focus rings, `prefers-reduced-motion` support, active-nav state,
labelled mobile navigation, loading/error states, and Persian/RTL
readiness (Vazirmatn font, `dir="rtl"`/`lang="fa"` where Persian text
appears, `dir="auto"` for user/source names) without flipping the
English UI.

Telegram reports use HTML parse mode with all dynamic text escaped:
identity header, one-line factual hook in a blockquote (data quality,
metric/headline counts), key numbers in `<code>`, long lists in an
expandable blockquote, deduplicated headlines with source link and time
in the chat timezone, and a one-line fact-vs-interpretation guardrail
("not trading advice"). Messages are capped below Telegram's 4096-char
limit by trimming headlines first. No interpretation is fabricated:
the summary section only shows provider-supplied text.

## Economic calendar / Forex Factory

Research (2026-12-24): Forex Factory has **no documented developer API**.
Its public Notices prohibit copying, republishing, or redistributing its
content — explicitly including calendar schedules/specs — without prior
written consent, and its Terms ask users not to access the service
through methods other than the interface provided. The widely used
weekly export (`https://nfs.faireconomy.media/ff_calendar_thisweek.json`)
is unofficial, current-week only, carries forecast/previous but no
actual, and is aggressively rate-limited (HTTP 429 after very few
requests). A separate Persian site, forexfactoryiran.ir, sells a paid
API (per-request pricing, API key required) and is not established as
official Forex Factory.

Decision: GMIB ships a provider adapter
(`supabase/functions/_shared/economic-calendar.ts`) that parses the
weekly-export shape, labels known indicators in Persian (NFP, CPI, GDP,
rate decisions, …), and formats events (time in chat timezone, currency,
impact, forecast/previous/actual only when present, attribution link)
in forex/economy reports — but fetching is **disabled by default**.
The operator enables it only by setting the Edge Function secret
`GMIB_FF_CALENDAR_ENABLED=true`, asserting they have Forex Factory's
written consent or another lawful basis. When enabled, payloads are
cached 6 hours in `economic_calendar_cache` (service-role only) to
respect rate limits; failures omit the section rather than fabricate.
Alternatives if consent is not obtained: a licensed calendar provider
(e.g. FXMacroData, Trading Economics, Finnhub) behind the same adapter
interface, official agency release calendars (BLS/Fed/ECB) clearly
labeled as such, or a user-added RSS source of the user's choosing.
Never label another provider's data as "Forex Factory".

Activation addition: after deploying `worker-tick`, set
`GMIB_FF_CALENDAR_ENABLED=true` only if consent/lawful basis exists;
otherwise leave unset (reports simply have no calendar section).
Rollback: unset the secret; the cache table is inert.


## UX Phase A (2026-12-24)

Telegram group settings no longer duplicate a status page or market-setup
page. The main page is Markets, Report times, Alerts, Language & time, Test
report, Dashboard, and Close. The former News page is **Alerts**; old
`gmib:news` callbacks still open it. Gold and oil are separate choices.
Schedule buttons explicitly toggle **all times** for that report type; exact
times remain dashboard-managed. Status copy states that the official
economic calendar is active, sharp-move alerts currently cover Bitcoin and
gold, and intraday oil alerts stay off until a licensed feed is available.


## UX Phase B (2026-12-24)

Each existing report time is toggled separately in Telegram; turning one
time on enables only that schedule row (and its market if needed), while
turning it off leaves other times unchanged. Markets with no schedule rows
offer adding the default 08:00/20:00 rows. `/language` and `/timezone` open
the same unified Language & time settings page after applying a valid value.
Group help and report/market errors include settings, test-report, or
dashboard next steps instead of dead-end text.
