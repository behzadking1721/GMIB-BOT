-- Reduce manual report cooldown from 5 minutes to 1 minute per chat.
-- Daily cap remains 10 per rolling 24 hours.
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
  IF v_latest IS NOT NULL AND v_latest > v_now - interval '1 minute' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'too-soon',
      'retry_after_seconds',
        GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_latest + interval '1 minute' - v_now)))::integer)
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
