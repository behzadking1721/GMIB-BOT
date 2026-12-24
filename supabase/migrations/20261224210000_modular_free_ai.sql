-- GMIB slice 9: modular free AI (Cloudflare Workers AI first).
--
-- Architecture invariants:
--   * provider/model/task/prompt-version are data, not bot logic;
--   * shared cache stores output + provenance, never credentials;
--   * quota claims are atomic and bounded below Cloudflare's free
--     10,000 Neurons/day allocation by app config (default 8,000);
--   * future BYOK/paid providers plug into the same cache/quota tables
--     through provider/model/scope columns; no user API keys are stored
--     by this migration;
--   * AI starts disabled. Enable only after the provider secret is set
--     and worker-tick/telegram-webhook are deployed.
--
-- Activation order: apply this migration, set Supabase secrets
-- CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_WORKERS_AI_TOKEN (Workers AI
-- Read/Edit only), deploy worker-tick, deploy telegram-webhook, merge
-- dashboard, then enable ai_enabled in Dashboard -> AI.
-- Rollback: set ai_enabled=false first, redeploy previous functions and
-- dashboard, then optionally drop RPCs/tables. Cache/usage history can
-- be retained safely; it contains no credentials.

BEGIN;

CREATE TABLE IF NOT EXISTS public.ai_cache (
  cache_key text PRIMARY KEY CHECK (char_length(cache_key) BETWEEN 1 AND 160),
  task text NOT NULL CHECK (task IN ('news_summary', 'why_important', 'grounded_qa')),
  language text NOT NULL CHECK (language IN ('fa', 'en')),
  input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
  prompt_version text NOT NULL CHECK (char_length(prompt_version) BETWEEN 1 AND 80),
  provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 80),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 160),
  output jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_cache_expires
  ON public.ai_cache (expires_at);
CREATE INDEX IF NOT EXISTS idx_ai_cache_task_created
  ON public.ai_cache (task, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day_utc date NOT NULL DEFAULT (now() AT TIME ZONE 'utc')::date,
  provider text NOT NULL CHECK (char_length(provider) BETWEEN 1 AND 80),
  model text NOT NULL CHECK (char_length(model) BETWEEN 1 AND 160),
  task text NOT NULL CHECK (task IN ('news_summary', 'why_important', 'grounded_qa')),
  scope_kind text NOT NULL DEFAULT 'shared'
    CHECK (scope_kind IN ('shared', 'telegram_user', 'chat', 'dashboard_user')),
  telegram_user_id bigint CHECK (telegram_user_id IS NULL OR telegram_user_id > 0),
  chat_id uuid REFERENCES public.chats(id) ON DELETE SET NULL,
  dashboard_user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'claimed'
    CHECK (status IN ('claimed', 'succeeded', 'failed', 'fallback', 'cache_hit')),
  estimated_units numeric(12,2) NOT NULL DEFAULT 0 CHECK (estimated_units >= 0),
  input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  unit text NOT NULL DEFAULT 'neurons' CHECK (char_length(unit) BETWEEN 1 AND 40),
  error_code text CHECK (error_code IS NULL OR char_length(error_code) <= 160),
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_day_provider
  ON public.ai_usage_events (day_utc, provider, status);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user_day
  ON public.ai_usage_events (telegram_user_id, day_utc)
  WHERE telegram_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_usage_created
  ON public.ai_usage_events (created_at DESC);

ALTER TABLE public.ai_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public.ai_cache
  FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON TABLE public.ai_usage_events
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.ai_cache TO authenticated;
GRANT SELECT ON TABLE public.ai_usage_events TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.ai_cache TO service_role;
GRANT ALL PRIVILEGES ON TABLE public.ai_usage_events TO service_role;

DROP POLICY IF EXISTS "main admin read ai cache" ON public.ai_cache;
CREATE POLICY "main admin read ai cache"
  ON public.ai_cache
  FOR SELECT TO authenticated
  USING (private.is_main_admin());

DROP POLICY IF EXISTS "main admin read ai usage" ON public.ai_usage_events;
CREATE POLICY "main admin read ai usage"
  ON public.ai_usage_events
  FOR SELECT TO authenticated
  USING (private.is_main_admin());

-- Non-sensitive defaults. ai_enabled is deliberately false: migration
-- alone must never start spending the shared free quota.
INSERT INTO public.app_settings (key, value)
VALUES
  ('ai_enabled', 'false'::jsonb),
  ('ai_provider', '"cloudflare-workers-ai"'::jsonb),
  ('ai_model', '"@cf/zai-org/glm-4.7-flash"'::jsonb),
  ('ai_daily_unit_budget', '8000'::jsonb),
  ('ai_per_user_daily_limit', '5'::jsonb),
  ('ai_news_summary_enabled', 'true'::jsonb),
  ('ai_why_important_enabled', 'true'::jsonb),
  ('ai_grounded_qa_enabled', 'true'::jsonb),
  ('ai_prompt_version', '"gmib-ai-v1"'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Atomically claim estimated provider units before a generation call.
-- Claimed/succeeded/fallback rows count against the budget because a
-- failed provider call may still have consumed inference. Cache hits do
-- not. Per-user limit counts claimed generations for that Telegram user.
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
  v_user_count integer;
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
      'remaining_units', GREATEST(0, p_daily_unit_budget - v_used)
    );
  END IF;

  IF p_telegram_user_id IS NOT NULL THEN
    SELECT count(*)
    INTO v_user_count
    FROM public.ai_usage_events
    WHERE day_utc = p_day_utc
      AND telegram_user_id = p_telegram_user_id
      AND status IN ('claimed', 'succeeded', 'failed', 'fallback');
    IF v_user_count >= p_per_user_daily_limit THEN
      RETURN pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'per_user_daily_limit',
        'used_units', v_used,
        'remaining_units', GREATEST(0, p_daily_unit_budget - v_used)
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
      0, p_daily_unit_budget - v_used - p_estimated_units)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.finish_ai_usage(
  p_claim_id uuid,
  p_status text,
  p_input_tokens integer,
  p_output_tokens integer,
  p_estimated_units numeric,
  p_unit text,
  p_error_code text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated integer;
BEGIN
  IF p_claim_id IS NULL
     OR p_status NOT IN ('succeeded', 'failed', 'fallback') THEN
    RAISE EXCEPTION 'invalid ai usage finish' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ai_usage_events
  SET status = p_status,
      input_tokens = GREATEST(0, COALESCE(p_input_tokens, 0)),
      output_tokens = GREATEST(0, COALESCE(p_output_tokens, 0)),
      estimated_units = GREATEST(
        estimated_units, COALESCE(p_estimated_units, estimated_units)),
      unit = COALESCE(NULLIF(p_unit, ''), unit),
      error_code = left(p_error_code, 160),
      finished_at = now()
  WHERE id = p_claim_id AND status = 'claimed';
  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN pg_catalog.jsonb_build_object('updated', v_updated > 0);
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_ai_usage(
  date, text, text, text, text, bigint, uuid, uuid, numeric, numeric, integer
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_usage(
  date, text, text, text, text, bigint, uuid, uuid, numeric, numeric, integer
) TO service_role;

REVOKE ALL ON FUNCTION public.finish_ai_usage(
  uuid, text, integer, integer, numeric, text, text
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_ai_usage(
  uuid, text, integer, integer, numeric, text, text
) TO service_role;

-- Private-chat request ledger gains the AI action. Replace the slice-7
-- function with the same limits and one additional allowed action.
ALTER TABLE public.telegram_private_requests
  DROP CONSTRAINT IF EXISTS telegram_private_requests_action_check;
ALTER TABLE public.telegram_private_requests
  ADD CONSTRAINT telegram_private_requests_action_check
  CHECK (action IN ('price', 'news', 'market', 'calendar', 'ai'));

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
  IF p_action NOT IN ('price', 'news', 'market', 'calendar', 'ai') THEN
    RAISE EXCEPTION 'invalid private action: %', p_action USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-private:' || p_telegram_user_id::text, 0)
  );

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
