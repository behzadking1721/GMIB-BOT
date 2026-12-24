# GMIB slice 4: Telegram-first onboarding

## What changed

- Adding or promoting GMIB in a group registers the chat as `pending` and
  sends one setup message with inline buttons. Existing chats are `legacy`
  and keep their current markets and schedules.
- Priority choices are crypto, forex, gold, and oil. Gold and oil share the
  existing `commodities` report type; `chats.asset_preferences.commodities`
  records which of them the admin selected. The commodities reporter only
  shows selected assets once a preference exists. A legacy commodities chat
  with no preference keeps the historical combined report.
- Setup covers market multi-select, fa/en language, important breaking
  news, timezone quick choices (or `/timezone IANA_NAME`), dashboard link,
  add-to-group, add-to-channel, share, and a test report after setup.
- Finishing or confirming setup creates missing daily schedules at 08:00
  and 20:00 in the chat timezone. It never overwrites an existing schedule
  row. `schedules` now allows multiple times per report type.
- Only a creator/administrator of the exact target chat can use setup
  callbacks. Ordinary members get a polite denial and the bot link. A group
  setup message cannot mutate another group. Callback query IDs are
  de-duplicated in `chat_onboarding_events`, so Telegram retries do not
  toggle a choice twice.
- Private `/start` shows add-to-group, add-to-channel, share, dashboard,
  and channel setup/claim instructions. Bot links use
  `TELEGRAM_BOT_USERNAME` when set, otherwise Telegram `getMe`; no username
  or secret is hard-coded. `GMIB_DASHBOARD_URL` may override the dashboard
  URL and must be HTTPS.

## Incomplete setup and inference

The welcome message suggests markets inferred from fa/en title keywords and
offers confirm/change/off. Nothing is auto-enabled at join time.

If a **group** is still `pending` after 24 hours, the existing scheduled
worker tick checks it once per tick batch:

1. Confident inference: send an admin-visible group notification with
   Confirm / Change / Turn off first, then enable the inferred markets and
   missing 08:00/20:00 schedules and mark the chat `inferred`.
2. Ambiguous title: mark the timeout checked and stay `pending`; no extra
   message and no silent enable.
3. Channels are never auto-enabled by timeout and never receive setup
   posts.

The notification uses a dedupe event. If sending fails, the event is
released and markets are not enabled. If a previous attempt already sent
the notification, the event proves it and enabling can safely resume.

## Channels

Telegram does not identify a reliable human sender for channel posts, so
GMIB does not accept setup or claim commands inside a channel.

- When GMIB is added/promoted in a channel, it registers the channel as
  pending and tries to DM the admin who added it. A bot cannot DM someone
  who has never started it; in that case the admin can open the bot and use
  `/setup @yourchannel` or `/setup -100...`.
- Private setup verifies with `getChatMember` that the sender is a
  creator/administrator of that exact channel and that GMIB is present.
  The deep-link payload only identifies the channel; it is not authority.
- Dashboard linking uses a separate channel-purpose claim code:
  `/claimchannel CODE @yourchannel` in private chat. The webhook verifies
  channel-admin status before consuming the one-time code. A group code
  cannot claim a channel and a channel code cannot claim a group.
- Private channels without a public username can use their numeric
  `-100...` ID if the admin knows it and GMIB is already a channel admin.
  There is no unauthenticated channel takeover path.

## Dashboard

Groups & Channels shows onboarding status, selected priority choices,
title suggestion, and Confirm / Keep reports off for pending or inferred
chats. It can generate separate group and channel claim codes and explains
the private channel flow. Schedule screens show and edit both daily times.

## Activation order

1. Apply only `20261224150000_telegram_onboarding.sql`.
2. Optionally set `TELEGRAM_BOT_USERNAME` and `GMIB_DASHBOARD_URL` in the
   Supabase Edge Function environment. Do not put secrets in either value.
3. Deploy `telegram-webhook` with `_shared/onboarding.ts`,
   `_shared/chat-settings.ts`, and `_shared/claim-code.ts`.
4. Deploy `worker-tick` with `_shared/onboarding.ts` and its existing
   shared files. Preserve `verify_jwt=false`; both functions do their own
   authentication.
5. Merge the PR so Cloudflare deploys the dashboard.
6. Run the manual test script below on test chats only. Confirm existing
   GMIB Test / GMIB TEST 2 markets and schedules were not changed.

The dashboard must not go live before the migration because it reads
onboarding columns and uses the three-column schedule conflict target.
The worker sweep must not go live before the migration because it queries
onboarding state and inserts two schedule times.

## Manual Telegram test script

Use a disposable group, a disposable channel, a second Telegram account
that is only a member, and the dashboard test account.

1. Private chat: send `/start`. Check add-to-group, add-to-channel, share,
   and dashboard buttons open the intended destinations.
2. Group named e.g. `Crypto Test`: add GMIB. Exactly one welcome/setup
   message appears, crypto is suggested, and no report schedule is enabled
   before confirmation.
3. As an ordinary member, tap a market button. It must be denied and must
   not change settings. As admin, toggle crypto/forex/gold/oil, language,
   breaking news, and timezone; the same message updates.
4. Tap Start reports. Verify 08:00 and 20:00 schedules for each selected
   report type in the dashboard, then send one test report and tap the
   test button again to verify the manual rate limit.
5. Remove and re-add GMIB to the completed group. Settings are preserved
   and no duplicate welcome or schedules appear.
6. Ambiguous group: add GMIB to a generically named group and leave setup
   incomplete. It must stay pending with no auto-enabled market.
7. Confident timeout: use a disposable pending crypto group whose
   `onboarding_started_at` is older than 24 hours in a test database, run
   one scheduled tick, and verify one notification, inferred status, and
   08:00/20:00 schedules. Run another tick and verify no duplicate message
   or schedules.
8. Channel: add GMIB as channel admin. Nothing is posted in the channel.
   Complete setup from the DM or `/setup @channel`; verify reports only
   start after Start/Confirm.
9. Channel claim: generate a channel code in the dashboard and send
   `/claimchannel CODE @channel` privately as channel admin. Verify the
   dashboard link. Repeat with a group code and with a non-admin account;
   both must fail without linking.
10. Existing chats: verify GMIB Test and GMIB TEST 2 kept their prior
    markets/schedules and did not receive onboarding messages.

## Rollback

1. Redeploy the previous `telegram-webhook` and `worker-tick`.
2. Revert the dashboard merge.
3. Leave onboarding columns/events in place; they are additive and ignored
   by old code. Do not restore the old two-column schedule uniqueness
   until duplicate report-type rows have been deliberately merged, because
   that would delete one of the two daily times.
4. Chats already onboarded keep ordinary markets/schedules and continue to
   work with the previous settings UI, which shows the first schedule row.


## UX Phase A (2026-12-24)

Pending group setup is deliberately five rows: crypto/forex, gold/oil,
language + human-readable report timezone, one **Start with these markets**
action (or **Start reports** when there is no confident suggestion), and
**Set up later** + dashboard. There is no duplicate confirm button, breaking
toggle, add, or share action while setup is pending. A confident title
suggestion is applied by the same Start action. Add/share actions appear only
after setup succeeds. Channel setup DMs contain setup + dashboard only, in
the acting admin's language when known, and never post setup UI in-channel.
