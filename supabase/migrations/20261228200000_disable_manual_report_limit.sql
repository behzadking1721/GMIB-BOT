-- Temporarily disable the manual-report cooldown and daily cap.
-- Intended future cooldown is 10 minutes; do not enforce it yet.
-- Also close stale claimed rows so an interrupted request cannot look
-- permanently pending. History is preserved.
UPDATE public.manual_report_requests
SET status = 'failed',
    error = COALESCE(error, 'stale_claim_cleared'),
    finished_at = now()
WHERE status = 'claimed'
  AND created_at < now() - interval '15 minutes';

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
  v_request_id uuid;
BEGIN
  IF p_report_type NOT IN ('crypto','forex','stocks','iranian','economy','commodities','all') THEN
    RAISE EXCEPTION 'invalid report_type: %', p_report_type USING ERRCODE = '22023';
  END IF;

  -- Serialize claims per chat for consistent request recording. No
  -- cooldown or daily cap is enforced while the timer is disabled.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-manual-report:' || p_chat_id::text, 0)
  );

  UPDATE public.manual_report_requests
  SET status = 'failed',
      error = COALESCE(error, 'stale_claim_cleared'),
      finished_at = now()
  WHERE chat_id = p_chat_id
    AND status = 'claimed'
    AND created_at < now() - interval '15 minutes';

  INSERT INTO public.manual_report_requests (chat_id, user_id, report_type)
  VALUES (p_chat_id, p_user_id, p_report_type)
  RETURNING id INTO v_request_id;

  RETURN jsonb_build_object('allowed', true, 'request_id', v_request_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.claim_manual_report(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_manual_report(uuid, uuid, text) TO service_role;
