-- GMIB pilot P0 (audit follow-up): drift-proof least-privilege RPC grants.
--
-- Why: earlier migrations revoke EXECUTE from PUBLIC/anon (and, for
-- service-role RPCs, authenticated) but generally do not revoke from the
-- remaining role. If production ever drifted (manual grant, restored
-- backup, dashboard edit), that residual grant would survive. This
-- migration re-asserts the exact intended ACL for every function created
-- by migrations up to 20261224230000: revoke from every API role first,
-- then grant only the one role that must call it.
--
-- Intended callers (unchanged behavior):
--   * public.create_chat_claim_code() / (text): authenticated dashboard
--     users only. The group/channel claim flow is preserved exactly; the
--     private implementation stays non-callable and still binds codes to
--     auth.uid(), whitelists purpose, stores only the hash, expires codes
--     after 15 minutes, and rate-limits to 10 codes/user/hour. The only
--     body changes are an advisory lock making that rate limit and the
--     "only newest code per purpose" invalidation atomic under concurrent
--     dashboard requests, and an explicit NULL-purpose rejection.
--   * private.is_main_admin / is_chat_admin / can_access_source:
--     authenticated only (RLS policy evaluation; service_role bypasses
--     RLS and never calls them, verified by grep of .rpc( call sites).
--   * Trigger functions (public + private): no API role. Trigger
--     invocation does not require EXECUTE for the invoking user.
--     Previously the private trigger functions had no REVOKE at all and
--     relied on the private schema not being API-exposed.
--   * All worker/webhook RPCs: service_role only. This also re-asserts
--     claim_ai_usage, whose CREATE OR REPLACE in 20261224220000 carried
--     no ACL statements (CREATE OR REPLACE preserves ACLs, so this is
--     defence in depth, not a behavior change).
--
-- Activation: apply after 20261224230000 (and after
-- 20261228130000_pilot_p0_alerts_ops.sql if that is applied first; this
-- migration does not reference its objects). No function signature,
-- return type, or dashboard/Edge Function code change is required.
-- Rollback: re-grant the previous ACLs; no data is touched.

BEGIN;

-- ============ claim codes: authenticated dashboard users only ============

CREATE OR REPLACE FUNCTION private.create_chat_claim_code(p_purpose text)
RETURNS TABLE (code text, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_expires_at timestamptz := now() + interval '15 minutes';
  v_hex text;
  v_attempt integer;
  i integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_purpose IS NULL OR p_purpose NOT IN ('group', 'channel') THEN
    RAISE EXCEPTION 'invalid claim purpose' USING ERRCODE = '22023';
  END IF;

  -- Serialize code generation per user so the hourly cap below and the
  -- invalidation of previous codes cannot race: without this, concurrent
  -- requests could each pass the count check and leave two valid codes
  -- for the same purpose.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-claim-code:' || v_user_id::text, 0)
  );

  IF (
    SELECT count(*) FROM public.chat_claim_codes AS c
    WHERE c.user_id = v_user_id AND c.created_at > now() - interval '1 hour'
  ) >= 10 THEN
    RAISE EXCEPTION 'too many claim codes; try again later' USING ERRCODE = '54000';
  END IF;

  -- Only the newest code for this purpose stays valid. Generating a channel
  -- code does not cancel a group code the user is about to use, or vice versa.
  UPDATE public.chat_claim_codes AS c
  SET invalidated_at = now()
  WHERE c.user_id = v_user_id
    AND c.purpose = p_purpose
    AND c.used_at IS NULL
    AND c.invalidated_at IS NULL;

  FOR v_attempt IN 1..5 LOOP
    v_hex := replace(gen_random_uuid()::text, '-', '');
    v_code := '';
    FOR i IN 0..9 LOOP
      v_code := v_code || substr(
        v_alphabet,
        (('x' || substr(v_hex, i * 2 + 1, 2))::bit(8)::integer % 32) + 1,
        1
      );
    END LOOP;
    BEGIN
      INSERT INTO public.chat_claim_codes (user_id, code_hash, expires_at, purpose)
      VALUES (
        v_user_id,
        encode(sha256(convert_to(v_code, 'UTF8')), 'hex'),
        v_expires_at,
        p_purpose
      );
      RETURN QUERY SELECT v_code, v_expires_at;
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      CONTINUE;
    END;
  END LOOP;
  RAISE EXCEPTION 'could not generate a claim code' USING ERRCODE = '54000';
END;
$function$;
REVOKE ALL ON FUNCTION private.create_chat_claim_code(text)
  FROM PUBLIC, anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_chat_claim_code()
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_chat_claim_code() TO authenticated;

REVOKE ALL ON FUNCTION public.create_chat_claim_code(text)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.create_chat_claim_code(text) TO authenticated;

-- ============ RLS helpers: authenticated only ============

REVOKE ALL ON FUNCTION private.is_main_admin()
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.is_main_admin() TO authenticated;

REVOKE ALL ON FUNCTION private.is_chat_admin(uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.is_chat_admin(uuid) TO authenticated;

REVOKE ALL ON FUNCTION private.can_access_source(uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION private.can_access_source(uuid) TO authenticated;

-- ============ trigger functions: no API role ============

REVOKE ALL ON FUNCTION public.handle_new_user()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.promote_first_admin()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.enforce_user_source_limit()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.validate_chat_timezone()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.validate_telegram_user_timezone()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.touch_donation_payment()
  FROM PUBLIC, anon, authenticated, service_role;

-- ============ worker/webhook RPCs: service_role only ============

REVOKE ALL ON FUNCTION public.claim_gmib_schedule_run(uuid, timestamptz, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_gmib_schedule_run(uuid, timestamptz, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_gmib_worker_tick(uuid, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_gmib_worker_tick(uuid, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.release_gmib_worker_tick(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_gmib_worker_tick(uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_manual_report(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_manual_report(uuid, uuid, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_telegram_private_request(bigint, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_telegram_private_request(bigint, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_telegram_group_ai_request(bigint, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_telegram_group_ai_request(bigint, bigint)
  TO service_role;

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

REVOKE ALL ON FUNCTION public.create_donation_intent(bigint, bigint, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_donation_intent(bigint, bigint, integer, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.approve_donation_pre_checkout(text, bigint, integer, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_donation_pre_checkout(text, bigint, integer, text, text, boolean)
  TO service_role;

REVOKE ALL ON FUNCTION public.record_donation_success(text, bigint, bigint, integer, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_donation_success(text, bigint, bigint, integer, text, text, text, text)
  TO service_role;

REVOKE ALL ON FUNCTION public.request_donation_refund(uuid, bigint)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_donation_refund(uuid, bigint)
  TO service_role;

REVOKE ALL ON FUNCTION public.claim_donation_refund(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_donation_refund(uuid, uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.complete_donation_refund(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_donation_refund(uuid, uuid)
  TO service_role;

REVOKE ALL ON FUNCTION public.fail_donation_refund(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fail_donation_refund(uuid, text)
  TO service_role;

COMMIT;
