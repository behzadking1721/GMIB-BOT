-- GMIB pilot P0: repair alert delivery ledger, least-privilege claim RPCs,
-- and rate-limited operational failure logging.
--
-- The pre-source-control news_deliveries table kept its legacy
-- news_deliveries_status_check (pending/running/succeeded/failed) when
-- slice 6 adopted it. Alert code writes claimed/sent/skipped, so every
-- claim failed and dedupe never worked. Normalize any legacy rows, drop
-- the legacy constraint, and keep one explicit status constraint.

BEGIN;

UPDATE public.news_deliveries
SET status = CASE status
  WHEN 'running' THEN 'claimed'
  WHEN 'succeeded' THEN 'sent'
  ELSE status
END
WHERE status IN ('running', 'succeeded');

ALTER TABLE public.news_deliveries
  DROP CONSTRAINT IF EXISTS news_deliveries_status_check,
  DROP CONSTRAINT IF EXISTS news_deliveries_status_valid;
ALTER TABLE public.news_deliveries
  ADD CONSTRAINT news_deliveries_status_valid CHECK (
    status IN ('pending','claimed','sent','failed','skipped')
  );

-- Claim codes are intentionally available to signed-in dashboard users:
-- each code is bound to auth.uid(), purpose-whitelisted, hash-only, and
-- rate-limited inside private.create_chat_claim_code. Re-assert the
-- narrowest grants so PUBLIC/anon can never execute either overload and
-- the private implementation is not directly callable.
REVOKE ALL ON FUNCTION private.create_chat_claim_code(text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_chat_claim_code()
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_chat_claim_code(text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_chat_claim_code() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_chat_claim_code(text) TO authenticated;

-- Operational log deduplication. Worker/collector failures can repeat
-- every minute; this state lets service-role code claim one visible
-- system_logs entry (and optionally one ops Telegram alert) per
-- fingerprint per cooldown window, while still counting repeats.
CREATE TABLE IF NOT EXISTS public.operational_log_state (
  fingerprint text PRIMARY KEY CHECK (char_length(fingerprint) BETWEEN 8 AND 200),
  scope text NOT NULL,
  level text NOT NULL CHECK (level IN ('warn','error')),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_logged_at timestamptz,
  occurrence_count bigint NOT NULL DEFAULT 0 CHECK (occurrence_count >= 0),
  last_message text NOT NULL DEFAULT ''
);
ALTER TABLE public.operational_log_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.operational_log_state
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.operational_log_state TO service_role;
DROP POLICY IF EXISTS "main admin read operational log state"
  ON public.operational_log_state;
CREATE POLICY "main admin read operational log state"
  ON public.operational_log_state
  FOR SELECT TO authenticated
  USING (private.is_main_admin());
GRANT SELECT ON TABLE public.operational_log_state TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_operational_log(
  p_fingerprint text,
  p_scope text,
  p_level text,
  p_message text,
  p_cooldown_seconds integer DEFAULT 3600
)
RETURNS TABLE (should_log boolean, occurrence_count bigint, suppressed_count bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := now();
  v_cooldown interval := make_interval(secs => LEAST(GREATEST(COALESCE(p_cooldown_seconds, 3600), 60), 86400));
  v_row public.operational_log_state%ROWTYPE;
  v_should_log boolean;
BEGIN
  IF p_fingerprint IS NULL OR char_length(p_fingerprint) NOT BETWEEN 8 AND 200
     OR p_scope IS NULL OR char_length(p_scope) NOT BETWEEN 1 AND 100
     OR p_level NOT IN ('warn','error') THEN
    RAISE EXCEPTION 'invalid operational log claim' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.operational_log_state AS s (
    fingerprint, scope, level, first_seen_at, last_seen_at,
    last_logged_at, occurrence_count, last_message
  ) VALUES (
    p_fingerprint, p_scope, p_level, v_now, v_now,
    v_now, 1, left(COALESCE(p_message, ''), 1000)
  )
  ON CONFLICT (fingerprint) DO UPDATE SET
    scope = EXCLUDED.scope,
    level = EXCLUDED.level,
    last_seen_at = v_now,
    occurrence_count = s.occurrence_count + 1,
    last_message = EXCLUDED.last_message,
    last_logged_at = CASE
      WHEN s.last_logged_at IS NULL OR s.last_logged_at <= v_now - v_cooldown
      THEN v_now ELSE s.last_logged_at END
  RETURNING * INTO v_row;

  v_should_log := v_row.last_logged_at = v_now;
  RETURN QUERY SELECT
    v_should_log,
    v_row.occurrence_count,
    CASE WHEN v_should_log THEN 0::bigint ELSE v_row.occurrence_count END;
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_operational_log(text,text,text,text,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_operational_log(text,text,text,text,integer)
  TO service_role;

COMMIT;
