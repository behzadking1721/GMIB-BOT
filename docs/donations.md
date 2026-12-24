# GMIB slice 8: voluntary donations

## Product rules

- Every GMIB feature is free for everyone.
- Donations are voluntary support only. They unlock **no** feature, priority,
  badge, signal, or other perk.
- The support button appears under **My settings** in ordinary-user private chat and in
  private help/terms/payment-support screens.
- Donation prompts are never inserted under scheduled/manual reports,
  breaking-news alerts, calendar alerts, or sharp-move alerts.
- The legacy `chats.donation_banner_enabled` column is no longer exposed in
  the dashboard and is not used to add prompts to reports.
- Telegram Stars invoices are created only in private chat. Group
  `/support`, `/donate`, `/paysupport`, and `/terms` commands return a deep
  link into private chat; channels do not create invoices.

## Official Telegram Stars flow verified

Verified against Telegram's official documentation on 2026-12-24:

- Bot Payments API for Digital Goods and Services:
  <https://core.telegram.org/bots/payments-stars>
- Bot API reference:
  <https://core.telegram.org/bots/api>

The implementation follows the official flow:

1. Send an invoice with `sendInvoice` and `currency: "XTR"`.
2. Receive `pre_checkout_query`.
3. Approve or reject it with `answerPreCheckoutQuery` within 10 seconds.
4. Wait for `successful_payment`; answering pre-checkout alone does not prove
   payment.
5. Store `telegram_payment_charge_id` for reconciliation and refunds.
6. Only then record the donation as paid and thank the user.

Additional official requirements reflected here:

- A non-empty `start_parameter` makes the invoice single-chat. GMIB uses a
  unique `donate_<payment-id>` value, so a forwarded invoice shows a deep
  link back to the bot instead of a reusable Pay button. A single-chat
  invoice sent to the bot's private chat can be paid once.
- The bot owner is responsible for payment disputes and support.
- The bot responds to `/paysupport`, `/support`, and `/terms`.
- Refunds use `refundStarPayment` with the paying user's Telegram ID and the
  stored `telegram_payment_charge_id`.
- Telegram recommends two-step verification for the bot-owner account,
  stable backups, dispute readiness, and compliance with Telegram's Terms
  and Bot Platform Developer Terms before going live.
- Payment testing belongs in Telegram's dedicated test environment. This PR
  does not perform a payment test.

### Provider token

No BotFather payment-provider token is required for Telegram Stars. That
token flow is for physical goods/services and third-party payment providers.
GMIB omits `provider_token` entirely from Stars invoices.

## User experience

Private menu:

- `⭐ حمایت داوطلبانه از GMIB` / `⭐ Support GMIB voluntarily`, shown only
  when Stars or a valid external link is enabled.
- Suggested amounts, defaulting to 25, 50, 100, and 250 Stars.
- Custom amount flow accepting English, Persian, and Arabic digits, for
  example `75`, `۷۵`, or `1,000 Stars`. Allowed range: 1–10,000 Stars.
  The pending custom-amount state expires after 15 minutes and can be
  cancelled with the button or `/cancel`.
- Optional external support link, shown only for a valid public HTTPS URL.
- Terms and payment-support buttons on the support screen.

Commands:

- `/support` or `/donate` — support screen.
- `/paysupport` — payment help, recent own Stars payments, refund requests.
- `/terms` — support terms and refund policy.
- `/cancel` — cancel a pending custom-amount entry.

Persian and English text both state that GMIB remains free and support gives
no extra advantage.

## Configuration

Dashboard **Donations** is main-admin only. The main admin can configure:

- Telegram Stars enabled/disabled;
- suggested amounts (1–6 whole numbers, each 1–10,000 Stars);
- optional external donation URL;
- Persian and English support text.

Settings are stored in `app_settings`:

- `donation_stars_enabled`
- `donation_suggested_amounts`
- `donation_external_url`
- `donation_text_fa`
- `donation_text_en`

Environment fallbacks for `telegram-webhook`:

- `GMIB_DONATION_STARS_ENABLED=true|false`
- `GMIB_DONATION_SUGGESTED_STARS=25,50,100,250`
- `GMIB_DONATION_EXTERNAL_URL=https://example.com/support-gmib`

Precedence: a present dashboard value wins. Environment values apply only
when the corresponding dashboard setting is absent. Saving a blank external
URL in the dashboard is an explicit choice and hides an env link. The
migration deliberately does not seed `donation_stars_enabled` or
`donation_external_url`, so Stars stay off by default and env fallback remains
possible until the main admin saves dashboard settings.

External-link validation requires:

- `https:` only;
- a public DNS hostname;
- no username/password;
- no localhost, `.local`, `.internal`, or `.lan` host;
- no IP literal;
- no non-standard port;
- maximum 2,048 characters.

Invalid or unset links are hidden. External donations are not recorded in the
Stars ledger, and their payment/refund rules belong to that provider. Do not
use an external link to sell digital goods/services or perks inside Telegram;
GMIB's link is only for voluntary support with no advantage.

## Ledger, idempotency, and RLS

Migration: `20261224200000_donations_stars.sql`

It adds:

- `telegram_user_preferences.pending_donation_requested_at`;
- `donation_payments` ledger;
- atomic RPCs for intent creation, pre-checkout approval, successful-payment
  recording, refund request, refund claim, refund completion, and refund
  failure release;
- default fa/en support text and suggested amounts, without enabling Stars;
- `INSERT, UPDATE` grant on `app_settings` for authenticated users, still
  restricted by existing main-admin RLS write policies (no delete grant).

Ledger states:

`created → invoice_sent → pre_checkout_approved → paid → refund_requested →
refund_processing → refunded`, plus `failed` and `expired`.

Safety properties:

- An intent row is created before `sendInvoice`, with a unique payload
  `gmibdon1:<uuid>`.
- Invoice creation is rate-limited per Telegram user (10/hour, 30/day).
- Invoices expire after 24 hours for pre-checkout purposes.
- Pre-checkout approval locks the ledger row and validates user, amount,
  currency `XTR`, status, expiry, and whether Stars are still enabled.
- A repeated `pre_checkout_query` with the same query ID is idempotent. A
  different query for an already-approved/paid invoice is rejected.
- `successful_payment` recording is idempotent by invoice payload and by
  unique `telegram_payment_charge_id`. Redelivered updates do not create a
  second row or second thank-you.
- User/amount/currency mismatches become conflicts, are logged without
  exposing the charge ID to the user, and direct the user to `/paysupport`.
- If Telegram reports a successful payment for an unknown payload, an orphan
  paid row is captured for reconciliation instead of losing the record.
- RLS is enabled. Authenticated dashboard users may select only when
  `private.is_main_admin()` is true. Group admins cannot read payment rows.
  Authenticated users have no insert/update/delete grant on the ledger.
- Ledger RPCs are `SECURITY DEFINER`, use an empty `search_path`, and are
  executable only by `service_role`.

## Refund and payment-support policy

The in-bot policy shown by `/terms` and `/paysupport` is:

- Accidental, duplicate, or unauthorized Stars payments may be submitted for
  review within 30 days through `/paysupport`.
- The user sees only their own recent payments and a short payment code; the
  Telegram charge ID is not shown in private chat.
- A refund request changes the ledger to `refund_requested`.
- The main admin reviews the queue in dashboard **Donations** and clicks
  **Refund Stars**.
- `worker-tick` requires a real main-admin Supabase bearer session. The
  internal scheduler secret cannot refund.
- The refund is claimed atomically before Telegram is called, so concurrent
  clicks cannot both call `refundStarPayment`.
- On Telegram success, or an already-refunded response during reconciliation,
  the ledger becomes `refunded` and the user is notified privately.
- On Telegram failure, the claim is released back to `refund_requested` with
  a stored error for the main admin.
- If Telegram refunds but ledger completion fails, the row stays in
  `refund_processing`; a later retry reconciles Telegram's already-refunded
  response instead of refunding twice.
- Simply changing one's mind about a voluntary donation does not guarantee a
  refund, but every request is reviewed in good faith.
- External-link donations follow that provider's refund policy; GMIB cannot
  refund them through Telegram.

## Dashboard statistics

Main-admin dashboard **Donations** shows:

- net Stars, gross paid Stars/count, refunded Stars/count;
- refund queue count;
- open invoice count;
- latest ledger rows with date, Telegram user ID, amount, status, truncated
  charge ID, refund request time, and last error;
- refund action for paid/refund-requested rows.

Statistics summarize the latest 1,000 ledger rows and the page says so when
that limit is reached. Read-only preview cannot save or refund. Demo mode
keeps settings in the browser and disables refunds.

## BotFather setup

No payment-provider token setup is needed for Stars. Do **not** add a
physical-goods payment provider just for donations.

Recommended BotFather command list:

```text
start - منوی اصلی GMIB
price - قیمت بازار
news - مهم‌ترین خبرها
calendar - تقویم اقتصادی رسمی
markets - انتخاب بازار
support - حمایت داوطلبانه از GMIB
paysupport - پشتیبانی پرداخت و بازپرداخت
terms - شرایط حمایت
language - زبان و منطقه زمانی
help - راهنما
```

English alternative descriptions:

```text
start - GMIB main menu
price - Market prices
news - Top headlines
calendar - Official economic calendar
markets - Choose a market
support - Support GMIB voluntarily
paysupport - Payment help and refunds
terms - Support terms
language - Language and timezone
help - Help
```

Recommended bot description/about text should keep the free/no-perks promise,
for example:

```text
GMIB | اخبار بازار — قیمت، خبرهای مهم و تقویم اقتصادی رسمی؛ کوتاه، با منبع و رایگان. حمایت داوطلبانه هیچ قابلیتی را باز نمی‌کند.
```

Before enabling Stars:

1. Turn on two-step verification for the Telegram account that owns the bot.
2. Confirm `/support`, `/paysupport`, and `/terms` are in the BotFather
   command list.
3. Confirm the bot name/description do not promise perks, signals, or paid
   features.
4. Decide the external donation URL, if any, and confirm that provider's
   terms, fees, tax, and refund process.
5. Confirm backups/retention for the payment ledger.

## Activation order

This PR is draft-only: no migration, deployment, merge, or payment test has
been performed.

When Fuir explicitly approves activation:

1. Apply only `20261224200000_donations_stars.sql`.
2. Verify `donation_payments` RLS/grants, RPC execute grants, indexes, and
   that Stars are still disabled/absent in settings.
3. Deploy `worker-tick` with `_shared/donations.ts` and its existing shared
   files. Preserve `verify_jwt=false` and all secrets.
4. Deploy `telegram-webhook` with `_shared/donations.ts`,
   `_shared/private-chat.ts`, and its existing shared files. Preserve
   `verify_jwt=false`, webhook secret handling, and all secrets.
5. Merge/deploy the dashboard.
6. Set BotFather commands/descriptions as above.
7. In dashboard **Donations**, review fa/en text, suggested amounts, and the
   external link. Keep Stars disabled until the webhook is confirmed live.
8. Private-chat smoke check without paying:
   - `/start` shows support only if Stars/external link is enabled;
   - `/support`, `/terms`, and `/paysupport` render in fa/en;
   - custom-amount prompt accepts Persian digits and `/cancel` works;
   - group `/support` redirects to private chat;
   - a normal report still has no donation button/prompt.
9. Enable Stars in the dashboard only after the above checks.
10. A real or test-environment payment/refund test requires separate explicit
    approval. Prefer Telegram's dedicated test environment first; if a
    production Stars test is approved, use the smallest amount, verify one
    ledger row, duplicate-update behavior, dashboard stats, `/paysupport`,
    and one refund.

Rollback:

1. Disable Stars and clear/hide the external link in the dashboard.
2. Redeploy the previous `telegram-webhook`, `worker-tick`, and dashboard.
3. Keep `donation_payments` and its RPCs if any real payment exists, because
   they are needed for refunds/reconciliation.
4. Only drop the ledger/RPCs and pending-amount column if no real payment was
   recorded and the data is no longer needed.

## Known limits

- Dashboard statistics summarize the latest 1,000 ledger rows.
- External donations are not tracked in GMIB's ledger.
- The bot cannot refund external-link donations.
- Stars availability, purchase pricing, taxes/fees, rewards, and withdrawal
  rules are controlled by Telegram and may vary by user/region.
- Donation income may have tax/accounting obligations outside GMIB; the bot
  owner remains responsible for legal and platform compliance.


## UX Phase A (2026-12-24)

Support is no longer on the private main menu; it lives under **My
settings**. Terms has Back + Main menu and does not repeat amount buttons.
Custom-amount entry has one **Cancel and go back** action that clears the
pending state. After a successful payment, GMIB offers Payment support +
Main menu rather than asking for support again.
