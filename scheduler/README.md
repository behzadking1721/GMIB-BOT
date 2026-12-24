# GMIB Cloudflare Scheduler

This Worker is the private Cron Trigger runner for the Supabase Edge Functions news-collector and worker-tick. It contains no credentials.

## Runtime

- Cron: every minute (UTC).
- Every five minutes: collect RSS/Atom news first, then run worker-tick.
- Other minutes: run worker-tick only.
- Authentication: x-gmib-internal-secret, stored as a Cloudflare Worker secret.
- The same GMIB_INTERNAL_SECRET value must be configured in both Supabase Edge Functions.
- The worker never logs the secret or response bodies.

The collector keeps its dashboard authorization: a valid main_admin bearer token is still required for manual dashboard collection. For scheduled collection it accepts only the matching internal secret.

## Before deployment

1. Confirm GMIB_INTERNAL_SECRET exists in the Supabase Edge Function environment.
2. Configure the exact same value with Wrangler:
   wrangler secret put GMIB_INTERNAL_SECRET --config scheduler/wrangler.jsonc
3. Validate locally:
   wrangler deploy --dry-run --config scheduler/wrangler.jsonc
4. Deploy only after validation:
   wrangler deploy --config scheduler/wrangler.jsonc
5. Verify Cron Trigger propagation and inspect Worker logs plus Supabase system_logs.

Never put the secret value in this file, a committed .env file, or chat messages.
