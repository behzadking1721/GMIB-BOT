-- GMIB group AI questions + honest per-user quota.
-- Ordinary group members may use /ask in the group. Anti-spam is atomic:
-- one question per user per 30s, five per group per minute, sixty per
-- group per rolling 24h. A user's daily AI quota counts successful
-- generations only (plus in-flight claims); cache/fallback display the
-- current count without consuming it.
-- Rollback: redeploy previous webhook/worker; dropping the request table
-- and restoring claim_ai_usage from 20261224210000 is optional.

BEGIN;

CREATE OR REPLACE FUNCTION public.claim_ai_usage(
  p_day_utc date,
  p_provider text,
  p_model text,
  p_task text,
  p_scope_kind text,
  p_telegram_user_id bigint,
  p_chat_id uuid,
  p_dashboard_user_id uuid,
  p_estimated_units numeric,
  p_daily_unit_budget numeric,
  p_per_user_daily_limit integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_used numeric;
  v_user_count integer := 0;
  v_id uuid;
BEGIN
  IF p_day_utc IS NULL OR p_provider IS NULL OR p_model IS NULL
     OR p_task NOT IN ('news_summary', 'why_important', 'grounded_qa')
     OR p_scope_kind NOT IN ('shared', 'telegram_user', 'chat', 'dashboard_user')
     OR p_estimated_units IS NULL OR p_estimated_units < 0
     OR p_daily_unit_budget IS NULL OR p_daily_unit_budget < 0
     OR p_per_user_daily_limit IS NULL OR p_per_user_daily_limit < 0 THEN
    RAISE EXCEPTION 'invalid ai usage claim' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'gmib-ai:' || p_day_utc::text || ':' || p_provider, 0)
  );

  -- Opportunistic retention: cache is disposable, usage is operational
  -- history. Keep both bounded without a separate cron job.
  DELETE FROM public.ai_cache WHERE expires_at <= now() - interval '1 day';
  DELETE FROM public.ai_usage_events
  WHERE created_at <= now() - interval '180 days';

  SELECT COALESCE(sum(estimated_units), 0)
  INTO v_used
  FROM public.ai_usage_events
  WHERE day_utc = p_day_utc
    AND provider = p_provider
    AND status IN ('claimed', 'succeeded', 'failed', 'fallback');

  IF v_used + p_estimated_units > p_daily_unit_budget THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'reason', 'daily_budget_exhausted',
      'used_units', v_used,
      'remaining_units', GREATEST(0, p_daily_unit_budget - v_used),
      'user_used', 0,
      'user_limit', p_per_user_daily_limit
    );
  END IF;

  IF p_telegram_user_id IS NOT NULL THEN
    SELECT count(*)
    INTO v_user_count
    FROM public.ai_usage_events
    WHERE day_utc = p_day_utc
      AND telegram_user_id = p_telegram_user_id
      -- Only an in-flight claim or a successful generation consumes the
      -- user's question quota. Cache hits and fallbacks never do, even
      -- though fallback provider units still count against the shared
      -- daily Neuron budget above.
      AND status IN ('claimed', 'succeeded');
    IF v_user_count >= p_per_user_daily_limit THEN
      RETURN pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'per_user_daily_limit',
        'used_units', v_used,
        'remaining_units', GREATEST(0, p_daily_unit_budget - v_used),
        'user_used', v_user_count,
        'user_limit', p_per_user_daily_limit
      );
    END IF;
  END IF;

  INSERT INTO public.ai_usage_events (
    day_utc, provider, model, task, scope_kind, telegram_user_id,
    chat_id, dashboard_user_id, status, estimated_units
  ) VALUES (
    p_day_utc, p_provider, p_model, p_task, p_scope_kind,
    p_telegram_user_id, p_chat_id, p_dashboard_user_id,
    'claimed', p_estimated_units
  )
  RETURNING id INTO v_id;

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'claim_id', v_id,
    'used_units', v_used + p_estimated_units,
    'remaining_units', GREATEST(
      0, p_daily_unit_budget - v_used - p_estimated_units),
    'user_used', v_user_count,
    'user_limit', p_per_user_daily_limit
  );
END;
$function$;


CREATE TABLE IF NOT EXISTS public.telegram_group_ai_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  telegram_chat_id bigint NOT NULL CHECK (telegram_chat_id <> 0),
  telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_telegram_group_ai_chat_created
  ON public.telegram_group_ai_requests (telegram_chat_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_telegram_group_ai_user_created
  ON public.telegram_group_ai_requests (telegram_chat_id, telegram_user_id, created_at DESC);
ALTER TABLE public.telegram_group_ai_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.telegram_group_ai_requests
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.telegram_group_ai_requests TO service_role;

CREATE OR REPLACE FUNCTION public.claim_telegram_group_ai_request(
  p_telegram_chat_id bigint,
  p_telegram_user_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_recent integer;
  v_group_minute integer;
  v_group_day integer;
  v_last timestamptz;
BEGIN
  IF p_telegram_chat_id IS NULL OR p_telegram_chat_id = 0
     OR p_telegram_user_id IS NULL OR p_telegram_user_id <= 0 THEN
    RAISE EXCEPTION 'invalid group ai request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-group-ai:' || p_telegram_chat_id::text, 0));
  DELETE FROM public.telegram_group_ai_requests
  WHERE created_at <= now() - interval '7 days';
  SELECT count(*), max(created_at) INTO v_user_recent, v_last
  FROM public.telegram_group_ai_requests
  WHERE telegram_chat_id = p_telegram_chat_id
    AND telegram_user_id = p_telegram_user_id
    AND created_at > now() - interval '30 seconds';
  SELECT count(*) INTO v_group_minute
  FROM public.telegram_group_ai_requests
  WHERE telegram_chat_id = p_telegram_chat_id
    AND created_at > now() - interval '1 minute';
  SELECT count(*) INTO v_group_day
  FROM public.telegram_group_ai_requests
  WHERE telegram_chat_id = p_telegram_chat_id
    AND created_at > now() - interval '24 hours';
  IF v_user_recent >= 1 THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false,
      'reason', 'user_cooldown',
      'retry_after_seconds', GREATEST(1, ceil(extract(epoch FROM
        (v_last + interval '30 seconds' - now())))::integer));
  END IF;
  IF v_group_minute >= 5 THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false,
      'reason', 'group_rate_limit', 'retry_after_seconds', 60);
  END IF;
  IF v_group_day >= 60 THEN
    RETURN pg_catalog.jsonb_build_object('allowed', false,
      'reason', 'group_daily_limit', 'retry_after_seconds', 3600);
  END IF;
  INSERT INTO public.telegram_group_ai_requests
    (telegram_chat_id, telegram_user_id)
  VALUES (p_telegram_chat_id, p_telegram_user_id);
  RETURN pg_catalog.jsonb_build_object('allowed', true);
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_telegram_group_ai_request(bigint, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_telegram_group_ai_request(bigint, bigint)
  TO service_role;

COMMIT;
