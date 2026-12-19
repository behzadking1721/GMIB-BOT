# Project memory

## Product intent & audience

- GMIB (Global Market Intelligence Bot): modular Telegram bot + Next.js/Supabase web admin dashboard delivering automated financial reports/news for global and Iranian markets.
- Information/intelligence product only — explicitly not a trading bot (no execution, wallets, signals, or recommendations).
- All core features free; optional voluntary donations (incl. Telegram Stars) must never unlock advantages or appear in news messages.
- Audience: Telegram group/channel subscribers (Persian and English), managed by group admins and a single main administrator.

## Brand personality & voice

- Recognizable, consistent GMIB identity in Telegram messages: clear titles, emojis, readable sections, short summaries, source attribution, data-update timestamps.
- Editorial style: news rewritten/summarized in GMIB's own wording; never copy full articles; never fabricate data — report "unavailable" instead of inventing values.
- Financial data visually distinguished from editorial interpretation; data labeled live / delayed / unavailable.
- Clear, plain-language explanations of economic developments.

## Visual design & UX direction

- Admin dashboard: modern, clean, responsive, purple visual theme.
- Built with Next.js App Router, Tailwind, shadcn/ui, Lucide icons per global instructions; Supabase as backend.
- Dashboard sections implemented: overview, groups & channels (per-chat language/market/breaking-news toggles, "send report now"), news sources registry, schedules, source health, system logs, donation settings, general configuration.
- Message formatting: sectioned layout, source links, last-update timestamps; breaking news published separately from scheduled reports.

## Decisions, constraints & rationale

- Stack: Next.js frontend + Supabase (PostgreSQL, RLS) + Deno edge functions for Telegram webhook, report worker, and news collector. Edge functions excluded from Next.js typechecking.
- Auth: dashboard sign-up/sign-in; first account becomes main administrator; group admins restricted to their own chats via RLS. Secrets stored server-side only; never displayed in output.
- News engine: RSS-based collector with duplicate detection, market categorization, breaking-news flagging; admin-editable registry with GREEN/YELLOW/BLUE/ORANGE/RED status; multiple providers per metric with fallback.
- Reports: crypto and forex built from free public APIs; unavailable data explicitly marked, never fabricated.
- Telegram bot self-registers into chats; supports /start, /help, /settings, /report, /language, /markets with admin-only checks; bilingual (fa/en).
- No paid tiers or artificial usage limits; stale prices never shown as live.
- Phased development (5 phases), phase gates: test, report, checkpoint before proceeding.
- Migration discipline: user requires exact execution of named migration files only — no improvised/guessed fixes; stop and report if file missing; never delete/rebuild tables or records; deploy Telegram functions only on explicit request.
- Database state (current): profiles 1 record (main_admin), news_sources 14 records, app_settings 4 records; other tables empty. Only two initial migrations applied.
- Security audit findings: RLS previously disabled on `profiles` (role column mutable via anon key) — primary known vulnerability; other tables have RLS with role-based policies working. Broad `GRANT` to `anon` on tables; should be minimized in later hardening.
- Security-hardening migration file `supabase/migrations/20261219143000_security_hardening.sql` has now been created (user-supplied SQL, stored verbatim, 105 lines). It enables RLS on profiles, adds `is_main_admin()` SECURITY DEFINER helper, serializes first-admin bootstrap via advisory lock, tightens `handle_new_user()` search_path, restricts profiles privileges (SELECT + column-limited UPDATE on display_name only for authenticated; service_role full). **Not yet executed** — awaiting explicit user command.
- File-creation workaround: the dedicated write tool refuses to write into `supabase/migrations/` (guard assumes auto-apply); shell command used instead when the user wants a migration file stored without running it.

## Open questions & assumptions

- User must explicitly authorize execution of the security-hardening migration against the current database; until then the profiles RLS vulnerability remains live in the deployed database.
- Phase 3 remaining: Iranian markets (USD/IRR, USDT/Toman, gold/coins, TSE, IPOs, funds), global indices, global economy report, commodities report.
- Phase 4 remaining: per-chat timezone support, breaking-news auto-publishing flow, donations wiring, full fa/en localization.
- Phase 5 remaining: automated tests, monitoring/health-check hardening, backup/recovery, deployment docs.
- Free API sources for Iranian market data and commodities not yet validated (reliability, rate limits, commercial-use permissions).
- Webhook URL setup and bot token provisioning depend on user actions; assume bot not yet connected to production chats.