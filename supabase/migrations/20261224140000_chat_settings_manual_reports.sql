-- GMIB multi-user core, slice 3: complete per-chat settings + manual reports.
--
-- What this does:
--   1. Validates chat settings in the database, not only in the UI:
--      enabled_markets must be a JSON array of known markets, timezone must
--      be a real IANA zone (checked against pg_timezone_names), and
--      schedules.time_of_day must be HH:MM. Language and report_type
--      already have CHECK constraints from the core schema.
--   2. Adds reports.trigger_kind ('scheduled' | 'manual' | 'unknown') so
--      manual test reports are distinct from scheduled deliveries and never
--      touch the gmib_schedule_runs ledger. Existing rows stay 'unknown'
--      because their origin was not recorded.
--   3. Adds public.manual_report_requests + claim_manual_report(): the
--      server-side rate limit for manual reports (1 per chat per 5 minutes,
--      10 per chat per rolling 24 hours). Claims are atomic under a
--      per-chat advisory lock. Only the service role (worker-tick) can
--      claim or read requests; dashboard users never touch this table.
--
-- No schedule, chat, or source data is changed: enabling/disabling reports
-- stays an explicit user action in the dashboard or Telegram settings.
--
-- Activation order: apply this migration first, then deploy worker-tick and
-- telegram-webhook, then merge/deploy the dashboard. The new dashboard
-- manual-report button sends report_type, which the old worker would ignore
-- (sending every enabled market, main admin only), so it must not go live
-- before the worker. Rollback: drop manual_report_requests, the claim
-- function, the validation trigger/constraints, and reports.trigger_kind;
-- settings written meanwhile remain valid under the old schema.

BEGIN;

-- ============ settings validation ============

ALTER TABLE public.chats
  DROP CONSTRAINT IF EXISTS chats_enabled_markets_valid;
ALTER TABLE public.chats
  ADD CONSTRAINT chats_enabled_markets_valid CHECK (
    jsonb_typeof(enabled_markets) = 'array'
    AND enabled_markets <@ '["crypto","forex","stocks","iranian","economy","commodities"]'::jsonb
  );

ALTER TABLE public.schedules
  DROP CONSTRAINT IF EXISTS schedules_time_of_day_valid;
ALTER TABLE public.schedules
  ADD CONSTRAINT schedules_time_of_day_valid
  CHECK (time_of_day ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- Timezone names cannot be a CHECK (needs a lookup), so validate with a
-- trigger. 'UTC' is always accepted; everything else must be an IANA name
-- PostgreSQL knows, which matches what Intl accepts in the worker.
CREATE OR REPLACE FUNCTION private.validate_chat_timezone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  IF NEW.timezone <> 'UTC' AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone
  ) THEN
    RAISE EXCEPTION 'invalid timezone: %', NEW.timezone USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS chats_validate_timezone ON public.chats;
CREATE TRIGGER chats_validate_timezone
  BEFORE INSERT OR UPDATE OF timezone ON public.chats
  FOR EACH ROW EXECUTE FUNCTION private.validate_chat_timezone();

-- ============ manual vs scheduled report history ============

ALTER TABLE public.reports
  ADD COLUMN IF NOT EXISTS trigger_kind text NOT NULL DEFAULT 'unknown'
  CHECK (trigger_kind IN ('scheduled', 'manual', 'unknown'));

-- ============ manual report rate limit ============

CREATE TABLE IF NOT EXISTS public.manual_report_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  -- Dashboard user who asked; null for Telegram /report (internal secret).
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  report_type text NOT NULL
    CHECK (report_type IN ('crypto','forex','stocks','iranian','economy','commodities','all')),
  status text NOT NULL DEFAULT 'claimed'
    CHECK (status IN ('claimed', 'succeeded', 'failed')),
  telegram_message_id bigint,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_manual_report_requests_chat_created
  ON public.manual_report_requests (chat_id, created_at DESC);

ALTER TABLE public.manual_report_requests ENABLE ROW LEVEL SECURITY;
-- No policies for anon/authenticated: only worker-tick (service role)
-- claims, finishes, and reads manual requests.
REVOKE ALL PRIVILEGES ON TABLE public.manual_report_requests FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.manual_report_requests TO service_role;

-- Atomically claim one manual report slot for a chat.
-- Limits: 1 per chat per 5 minutes, 10 per chat per rolling 24 hours.
-- Returns jsonb: {allowed, request_id?, retry_after_seconds?, reason}.
CREATE OR REPLACE FUNCTION public.claim_manual_report(
  p_chat_id uuid,
  p_user_id uuid,
  p_report_type text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := now();
  v_day_count integer;
  v_oldest_in_day timestamptz;
  v_latest timestamptz;
  v_request_id uuid;
BEGIN
  IF p_report_type NOT IN ('crypto','forex','stocks','iranian','economy','commodities','all') THEN
    RAISE EXCEPTION 'invalid report_type: %', p_report_type USING ERRCODE = '22023';
  END IF;

  -- Serialize claims per chat so concurrent requests cannot both pass.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-manual-report:' || p_chat_id::text, 0)
  );

  SELECT count(*), min(created_at), max(created_at)
    INTO v_day_count, v_oldest_in_day, v_latest
  FROM public.manual_report_requests
  WHERE chat_id = p_chat_id
    AND created_at > v_now - interval '24 hours';

  IF v_day_count >= 10 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'daily-limit',
      'retry_after_seconds',
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_oldest_in_day + interval '24 hours' - v_now)))::integer)
    );
  END IF;

  IF v_latest IS NOT NULL AND v_latest > v_now - interval '5 minutes' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'too-soon',
      'retry_after_seconds',
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_latest + interval '5 minutes' - v_now)))::integer)
    );
  END IF;

  INSERT INTO public.manual_report_requests (chat_id, user_id, report_type)
  VALUES (p_chat_id, p_user_id, p_report_type)
  RETURNING id INTO v_request_id;

  RETURN jsonb_build_object('allowed', true, 'request_id', v_request_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_manual_report(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_manual_report(uuid, uuid, text) TO service_role;

COMMIT;

-- 5. Economic-calendar cache (service-role only). The Forex Factory weekly
--    export adapter is disabled by default (GMIB_FF_CALENDAR_ENABLED);
--    see docs/chat-settings.md for the licensing evidence. This table only
--    caches a provider payload to respect rate limits when enabled.
create table if not exists public.economic_calendar_cache (
  cache_key text primary key,
  payload jsonb not null,
  fetched_at timestamptz not null default now()
);
alter table public.economic_calendar_cache enable row level security;
revoke all on public.economic_calendar_cache from public, anon, authenticated;
grant all on public.economic_calendar_cache to service_role;
