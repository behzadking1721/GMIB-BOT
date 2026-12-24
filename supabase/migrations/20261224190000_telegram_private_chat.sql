-- GMIB slice 7: ordinary-user private chat.
--
-- Adds only Telegram-user preferences and a private-request rate-limit
-- ledger. Dashboard users cannot read either table: telegram-webhook and
-- worker-tick use the service role. No chat, schedule, source, report, or
-- delivery data is changed.
--
-- Activation order: apply this migration first, deploy worker-tick (private
-- preview mode), then deploy telegram-webhook. Rollback: deploy the previous
-- webhook/worker first, then drop the claim function and both tables.

BEGIN;

CREATE TABLE IF NOT EXISTS public.telegram_user_preferences (
  telegram_user_id bigint PRIMARY KEY,
  language text NOT NULL DEFAULT 'fa' CHECK (language IN ('fa', 'en')),
  timezone text NOT NULL DEFAULT 'Asia/Tehran',
  favorite_market text NOT NULL DEFAULT 'crypto'
    CHECK (favorite_market IN ('crypto', 'forex', 'gold', 'oil', 'economy')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION private.validate_telegram_user_timezone()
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
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS telegram_user_preferences_validate_timezone
  ON public.telegram_user_preferences;
CREATE TRIGGER telegram_user_preferences_validate_timezone
  BEFORE INSERT OR UPDATE OF timezone ON public.telegram_user_preferences
  FOR EACH ROW EXECUTE FUNCTION private.validate_telegram_user_timezone();

ALTER TABLE public.telegram_user_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.telegram_user_preferences
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.telegram_user_preferences TO service_role;

CREATE TABLE IF NOT EXISTS public.telegram_private_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_user_id bigint NOT NULL,
  action text NOT NULL CHECK (action IN ('price', 'news', 'market', 'calendar')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_telegram_private_requests_user_created
  ON public.telegram_private_requests (telegram_user_id, created_at DESC);

ALTER TABLE public.telegram_private_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.telegram_private_requests
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.telegram_private_requests TO service_role;

-- Atomically claim one data request. Menu/help/language taps do not call
-- this function. Limits are deliberately generous for a human tapping
-- buttons, while still bounding provider/database abuse per Telegram user.
CREATE OR REPLACE FUNCTION public.claim_telegram_private_request(
  p_telegram_user_id bigint,
  p_action text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := now();
  v_minute_count integer;
  v_day_count integer;
  v_oldest_minute timestamptz;
  v_oldest_day timestamptz;
  v_request_id uuid;
BEGIN
  IF p_telegram_user_id IS NULL OR p_telegram_user_id <= 0 THEN
    RAISE EXCEPTION 'invalid telegram_user_id' USING ERRCODE = '22023';
  END IF;
  IF p_action NOT IN ('price', 'news', 'market', 'calendar') THEN
    RAISE EXCEPTION 'invalid private action: %', p_action USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-private:' || p_telegram_user_id::text, 0)
  );

  -- Opportunistic retention cleanup for this user only.
  DELETE FROM public.telegram_private_requests
  WHERE telegram_user_id = p_telegram_user_id
    AND created_at <= v_now - interval '7 days';

  SELECT
    count(*) FILTER (WHERE created_at > v_now - interval '1 minute'),
    count(*),
    min(created_at) FILTER (WHERE created_at > v_now - interval '1 minute'),
    min(created_at)
  INTO v_minute_count, v_day_count, v_oldest_minute, v_oldest_day
  FROM public.telegram_private_requests
  WHERE telegram_user_id = p_telegram_user_id
    AND created_at > v_now - interval '24 hours';

  IF v_day_count >= 200 THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'reason', 'daily-limit',
      'retry_after_seconds', GREATEST(
        1,
        CEIL(EXTRACT(EPOCH FROM (v_oldest_day + interval '24 hours' - v_now)))::integer
      )
    );
  END IF;

  IF v_minute_count >= 20 THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'reason', 'minute-limit',
      'retry_after_seconds', GREATEST(
        1,
        CEIL(EXTRACT(EPOCH FROM (v_oldest_minute + interval '1 minute' - v_now)))::integer
      )
    );
  END IF;

  INSERT INTO public.telegram_private_requests (telegram_user_id, action)
  VALUES (p_telegram_user_id, p_action)
  RETURNING id INTO v_request_id;

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'request_id', v_request_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_telegram_private_request(bigint, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_telegram_private_request(bigint, text)
  TO service_role;

COMMIT;
