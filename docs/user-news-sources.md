# Personal news sources (multi-user slice 2)

## User flow

1. A signed-in dashboard user opens **News Sources**.
2. They enter a name, market category, language, and a public HTTPS RSS/Atom URL.
3. **Test feed** validates the URL and returns the item count/sample title without saving.
4. **Test & add** validates again on the server and creates a personal source owned by the JWT user. Client-supplied owner IDs are ignored.
5. In **Sources for a chat**, the user chooses sources for a connected chat.
   - No selection rows = active default GMIB RSS sources (backward compatible).
   - Any selection rows = explicit mode; only checked active sources feed that chat.
   - Reset deletes selection rows and returns the chat to defaults.
6. Personal sources can be enabled/disabled/deleted by their owner. Changing a feed URL requires delete + validated re-add.

The main admin can also create a default GMIB source (`scope=global`) and manage all sources. Other users can read/select defaults but cannot edit or delete them, and cannot read or select another user's personal source.

## Limits

- 20 personal sources per non-main-admin user (database trigger).
- 20 validation/create attempts per user per hour (`source_validation_attempts`, service-role only).
- Feed fetch: HTTPS hostname only, standard port only, no URL credentials, max 3 redirects, 10s validation / 12s collection timeout, 2 MB response cap.
- Collector concurrency remains 3 feeds at a time.

## SSRF protections and residual risk

Validation and every collector fetch reject localhost, `.local`/`.internal`-style names, metadata hostnames, all IP literals, non-443 ports, credentialed URLs, and redirects to any of those. When the Edge runtime exposes `Deno.resolveDns`, A/AAAA results are checked and private/link-local/metadata addresses are rejected before fetching, including after each redirect.

Residual risk: DNS rebinding/TOCTOU cannot be fully eliminated with a hostname fetch API because the address checked by `resolveDns` is not pinned for the subsequent `fetch`, and some runtimes may not expose `resolveDns` at all. The remaining controls are public-hostname-only URLs, redirect revalidation, timeouts, response caps, no credentials/secrets sent to feeds, and collector isolation. A future hardening step is an egress proxy that resolves, validates, and pins the destination IP while preserving TLS SNI/Host.

## Isolation model

- `news_sources.owner_id = null` is a global default; non-null is personal.
- RLS: authenticated users read defaults + own sources; main admin reads all.
- Direct authenticated inserts are not granted. Creation goes through `source-validate` after JWT verification and feed validation.
- Authenticated updates are column-limited and cannot change `owner_id`, `feed_url`, or `kind`.
- `chat_sources` RLS requires chat membership (or main admin) and source accessibility, so a user cannot select another user's private source for their chat.
- `news_items` deduplication is per source (`source_id, url_hash`), so the same article from a private and a global feed remains separate rows with separate ownership.
- `worker-tick` filters every report's news, including breaking items, by the chat's resolved source IDs.
- Source health is visible to the source owner and main admin. `news_items` and `system_logs` remain main-admin only.

## Activation order

Do not merge/deploy the dashboard first.

1. Apply exactly `supabase/migrations/20261224130000_user_news_sources.sql` with explicit owner instruction.
2. Deploy `source-validate` (new), `news-collector`, and `worker-tick`, including `_shared/source-validation.ts` and `_shared/source-selection.ts` as applicable. Preserve existing `verify_jwt=false` settings; functions perform their own auth.
3. Merge the PR so Cloudflare deploys the dashboard.
4. Test with GMIB Test in default mode first: existing crypto schedule behavior should be unchanged.
5. Test a personal source with a second account: add/test feed, select it for one chat, verify another account cannot see/select it, and verify reports only include selected sources.
6. Revoke temporary migration/deploy tokens when activation is complete.

## Rollback

- Dashboard/function rollback: revert the PR merge and redeploy previous `news-collector`/`worker-tick`; delete/disable `source-validate`.
- Database rollback requires a new explicit migration: drop `chat_sources` and `source_validation_attempts`, remove slice-2 policies/trigger/helpers, restore prior source/health policies, and decide whether to keep or delete personal source rows.
- Restoring global `news_items(url_hash)` uniqueness is only safe after resolving duplicate URLs that may have been collected per source while slice 2 was active. Keeping per-source dedup is harmless even if personal sources are disabled.
