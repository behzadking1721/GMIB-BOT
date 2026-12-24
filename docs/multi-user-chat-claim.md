# Multi-user core, slice 1: connecting a Telegram group to a dashboard account

GMIB is moving from a single-admin panel to a multi-user product: each
dashboard user manages only their own Telegram chats, and the main admin
sees everything. Slice 1 adds the missing link between a Telegram group
and a dashboard account, and tightens row-level security to match.

## How claiming works

1. The user signs in to the dashboard and opens **Groups & Channels**.
2. They add the GMIB bot to their Telegram group (the bot registers the
   chat automatically) and click **Generate claim code**.
3. The dashboard calls the `create_chat_claim_code()` RPC. Postgres
   generates a 10-character code from a 32-character unambiguous alphabet
   (~50 bits), stores **only its SHA-256 hash** in `chat_claim_codes`,
   sets a 15-minute expiry, invalidates the user's previous unused codes,
   and rate-limits generation to 10 codes per user per hour.
4. A **group admin** (creator or administrator, verified by the bot via
   Telegram `getChatMember`) sends `/claim CODE` in the group.
5. `telegram-webhook` hashes the code and consumes it with a single
   conditional `UPDATE ... WHERE used_at IS NULL AND invalidated_at IS NULL
   AND expires_at > now()`, so a code can never be redeemed twice, then
   inserts the `(chat_id, user_id)` link into `chat_admins`.
6. Failed attempts are logged (without the code) and capped at 10 per
   chat per 10 minutes. The bot replies with a generic invalid/expired
   message that does not reveal which check failed.

Channels are not claimable yet: a channel post does not reliably identify
which admin sent it, so `/claim` in a channel is ignored for now. A
separate channel flow is planned.

## Access rules after this slice

| Data | Main admin | Group admin |
| --- | --- | --- |
| Chats | all | only chats linked in `chat_admins` |
| Schedules | all | read/create/update for linked chats |
| Reports | all | only reports of linked chats |
| News items, source health, system logs | yes | no (platform data) |
| App settings | all | only the `default_language` key |
| Claim code hashes | no API access | no API access |

Edge Functions keep using the service role and are unaffected by these
policies. A side effect for group admins: the dashboard overview/markets
counts and the health/logs pages now show nothing, because that data is
platform-wide. Per-chat views come with later slices.

## Activation order (important)

This change is **not** live until all three steps happen, in this order:

1. **Apply the migration** `20261224120000_multi_user_chat_claim.sql`
   (only with the project owner's explicit instruction naming this file).
2. **Deploy the `telegram-webhook` Edge Function** with the new
   `_shared/claim-code.ts` helper included.
3. **Merge this PR** so the dashboard (Cloudflare Workers Builds) ships
   the claim UI. The UI calls `create_chat_claim_code()`, so it must not
   go live before step 1.

Until step 2, `/claim` is simply an unknown command to the live bot, and
until step 1 the dashboard button would error — which is why the order
matters. Nothing in this PR changes schedules, sends messages, or touches
production data by itself.

## Rollback

- Dashboard: revert the PR merge (claim card disappears).
- Webhook: redeploy the previous `telegram-webhook` version.
- Database: drop `chat_claim_codes` and `create_chat_claim_code()`, and
  restore the previous `authenticated read ...` policies if the looser
  access is really wanted. `chat_admins` rows created by claims are
  ordinary memberships; keep or delete them as needed.
