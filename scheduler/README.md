# GMIB Cloudflare Scheduler (local draft)

This Worker is a separate, private Cron Trigger runner for the Supabase Edge Function
`worker-tick`. It does not contain credentials and has not been deployed.

## Runtime

- Cron: every minute (UTC; the Supabase Worker calculates each destination's timezone).
- Endpoint: the existing GMIB `worker-tick` Edge Function.
- Authentication: `x-gmib-internal-secret`, stored as a Cloudflare Worker secret.
- The request body is `{}`; an empty scheduled tick is handled by the Edge Function.
- The Edge Function's global tick lease prevents overlapping scheduled runs.
- The secret is never printed in logs or included in this repository.

## Before deployment

1. Confirm the Cloudflare account has room for one additional Cron Trigger.
2. Confirm `GMIB_INTERNAL_SECRET` is configured in the Supabase Edge Function environment.
3. Set the exact same secret with Wrangler for this Worker:
   `wrangler secret put GMIB_INTERNAL_SECRET --config scheduler/wrangler.jsonc`
4. Validate the Worker locally, then deploy only after an explicit production release decision:
   `wrangler deploy --config scheduler/wrangler.jsonc`
5. Verify Cron Trigger propagation and inspect Worker logs plus Supabase `system_logs`.

Do not add the secret value to this file, a .env file committed to Git, or chat messages.
