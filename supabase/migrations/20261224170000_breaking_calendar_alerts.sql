-- GMIB slice 6: breaking news, economic-calendar alerts, sharp moves.
--
-- Deliberate news_deliveries model:
--   * The live table predates source control (news_item_id/chat_id/status/
--     attempt_count/claim fields). This migration adopts it in place:
--     news_item_id becomes nullable so calendar/sharp alerts share the same
--     per-chat delivery ledger, and alert_kind + dedupe_key make every
--     alert idempotent per chat. No existing row is rewritten or deleted.
--   * Authenticated dashboard users may SELECT only deliveries for chats
--     they administer (main admin: all). They can never insert/update/
--     delete; only service_role (worker-tick) claims, sends, pins, unpins.
--   * chats.alert_settings holds caps/cooldown/quiet-hours/pin opt-in.
--     Pinning defaults OFF. Existing breaking_news_enabled stays the
--     master breaking switch for backward compatibility.
--   * alert_price_observations stores timestamped samples used for 1h
--     sharp-move checks (service-role only). Daily/delayed oil data is
--     never sampled as intraday; oil alerts need a licensed intraday feed.
--   * calendar_provider_status is a non-sensitive status row the dashboard
--     can read, so "calendar inactive: no lawful provider" is visible
--     instead of silently doing nothing.
--
-- Activation order: apply this migration first, then deploy worker-tick
-- and telegram-webhook, then merge/deploy dashboard. Old worker ignores
-- new columns; new worker requires them, so worker must not go first.
-- Rollback: drop the two new tables, alert columns/indexes/policies, and
-- chats.alert_settings; deliveries already sent remain in Telegram.

BEGIN;

ALTER TABLE public.chats
  ADD COLUMN IF NOT EXISTS alert_settings jsonb NOT NULL DEFAULT '{
    "calendar_enabled": true,
    "sharp_moves_enabled": true,
    "pin_important": false,
    "quiet_hours_enabled": true,
    "quiet_start": "23:00",
    "quiet_end": "07:00",
    "quiet_bypass_critical": true,
    "breaking_daily_cap": 3,
    "breaking_cooldown_minutes": 60,
    "calendar_daily_cap": 6,
    "sharp_daily_cap": 3,
    "sharp_cooldown_minutes": 240
  }'::jsonb;

ALTER TABLE public.chats
  DROP CONSTRAINT IF EXISTS chats_alert_settings_object;
ALTER TABLE public.chats
  ADD CONSTRAINT chats_alert_settings_object
  CHECK (jsonb_typeof(alert_settings) = 'object');

-- Adopt news_deliveries (create only for fresh installs).
CREATE TABLE IF NOT EXISTS public.news_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  news_item_id uuid REFERENCES public.news_items(id) ON DELETE SET NULL,
  chat_id uuid NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  attempt_count smallint NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  claim_token uuid,
  finished_at timestamptz,
  last_error text,
  telegram_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.news_deliveries
  ALTER COLUMN news_item_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS alert_kind text NOT NULL DEFAULT 'breaking_news',
  ADD COLUMN IF NOT EXISTS dedupe_key text,
  ADD COLUMN IF NOT EXISTS market text,
  ADD COLUMN IF NOT EXISTS payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pin_status text NOT NULL DEFAULT 'not_requested',
  ADD COLUMN IF NOT EXISTS pinned_at timestamptz,
  ADD COLUMN IF NOT EXISTS unpin_after timestamptz,
  ADD COLUMN IF NOT EXISTS unpinned_at timestamptz;

-- Backfill dedupe keys for pre-existing rows without touching their status.
UPDATE public.news_deliveries
SET dedupe_key = 'legacy:' || id::text
WHERE dedupe_key IS NULL;

ALTER TABLE public.news_deliveries
  ALTER COLUMN dedupe_key SET NOT NULL;

ALTER TABLE public.news_deliveries
  DROP CONSTRAINT IF EXISTS news_deliveries_alert_kind_valid,
  DROP CONSTRAINT IF EXISTS news_deliveries_status_valid,
  DROP CONSTRAINT IF EXISTS news_deliveries_pin_status_valid;
ALTER TABLE public.news_deliveries
  ADD CONSTRAINT news_deliveries_alert_kind_valid CHECK (
    alert_kind IN ('breaking_news','calendar_warning_30','calendar_warning_15','calendar_result','sharp_move')
  ),
  ADD CONSTRAINT news_deliveries_status_valid CHECK (
    status IN ('pending','claimed','sent','failed','skipped')
  ),
  ADD CONSTRAINT news_deliveries_pin_status_valid CHECK (
    pin_status IN ('not_requested','pinned','pin_failed','unpinned','unpin_failed')
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_news_deliveries_chat_dedupe
  ON public.news_deliveries (chat_id, dedupe_key);
CREATE INDEX IF NOT EXISTS idx_news_deliveries_chat_created
  ON public.news_deliveries (chat_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_deliveries_unpin_due
  ON public.news_deliveries (unpin_after)
  WHERE pin_status = 'pinned' AND unpin_after IS NOT NULL;

ALTER TABLE public.news_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.news_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.news_deliveries TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.news_deliveries TO service_role;
DROP POLICY IF EXISTS "chat admins read own alert deliveries" ON public.news_deliveries;
CREATE POLICY "chat admins read own alert deliveries"
  ON public.news_deliveries
  FOR SELECT TO authenticated
  USING (private.is_main_admin() OR private.is_chat_admin(chat_id));

CREATE TABLE IF NOT EXISTS public.alert_price_observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset text NOT NULL CHECK (asset IN ('BTC','GOLD','BRENT','WTI')),
  price numeric NOT NULL CHECK (price > 0),
  source text NOT NULL,
  source_url text,
  observed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset, source, observed_at)
);
CREATE INDEX IF NOT EXISTS idx_alert_price_obs_asset_time
  ON public.alert_price_observations (asset, observed_at DESC);
ALTER TABLE public.alert_price_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.alert_price_observations FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.alert_price_observations TO service_role;

CREATE TABLE IF NOT EXISTS public.calendar_provider_status (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  provider text NOT NULL DEFAULT 'none',
  active boolean NOT NULL DEFAULT false,
  supports_actual boolean NOT NULL DEFAULT false,
  reason text NOT NULL DEFAULT 'No lawful economic-calendar provider is configured; calendar alerts are safely inactive.',
  last_checked_at timestamptz,
  last_success_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.calendar_provider_status (id) VALUES (true)
ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.calendar_provider_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.calendar_provider_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.calendar_provider_status TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.calendar_provider_status TO service_role;
DROP POLICY IF EXISTS "authenticated read calendar provider status" ON public.calendar_provider_status;
CREATE POLICY "authenticated read calendar provider status"
  ON public.calendar_provider_status
  FOR SELECT TO authenticated
  USING (true);

COMMIT;
