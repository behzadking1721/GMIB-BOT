-- GMIB multi-user core, slice 1: secure chat claiming + ownership RLS.
--
-- What this does:
--   1. Adds public.chat_claim_codes. A signed-in dashboard user generates a
--      short one-time code via public.create_chat_claim_code(); only the
--      SHA-256 hash of the code is stored, it expires after 15 minutes, and
--      generating a new code invalidates the user's previous unused codes.
--      A Telegram group admin then sends "/claim CODE" in the group; the
--      telegram-webhook Edge Function (service role) verifies the sender is
--      a group creator/administrator, consumes the code atomically, and
--      links the dashboard user to the chat in public.chat_admins.
--   2. Tightens read policies that previously let every authenticated user
--      read everything: reports are limited to the user's linked chats,
--      news_items / source_health / system_logs become main-admin only, and
--      app_settings is main-admin only except the harmless
--      'default_language' key the dashboard settings page reads.
--   3. Lets a group admin insert schedule rows for their own chats (the
--      dashboard upserts schedules; previously only UPDATE was allowed, so
--      a group admin could not create a schedule row that did not exist).
--
-- Chats and schedules already had membership-based policies and are left
-- as they are. Service-role access (Edge Functions) is preserved everywhere.
--
-- Activation order: apply this migration first, then deploy the updated
-- telegram-webhook, then merge/deploy the dashboard. The dashboard claim UI
-- calls create_chat_claim_code(), so it must not go live before this
-- migration. Rollback: drop the new table/function and restore the previous
-- "authenticated read ..." policies; chat_admins links created by claims
-- are ordinary membership rows and can be kept or deleted by the main admin.

BEGIN;

-- ============ claim codes table ============

CREATE TABLE IF NOT EXISTS public.chat_claim_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- SHA-256 hex of the normalized code. The plaintext code is never stored.
  code_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  invalidated_at timestamptz,
  claimed_chat_id uuid REFERENCES public.chats(id) ON DELETE SET NULL,
  claimed_telegram_user_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_chat_claim_codes_user_created
  ON public.chat_claim_codes (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_claim_codes_expires
  ON public.chat_claim_codes (expires_at);

ALTER TABLE public.chat_claim_codes ENABLE ROW LEVEL SECURITY;
-- No policies for anon/authenticated: hashes are never exposed through the
-- API. Codes are created only through the SECURITY DEFINER RPC below and
-- consumed only by the service-role telegram-webhook.
REVOKE ALL PRIVILEGES ON TABLE public.chat_claim_codes FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.chat_claim_codes TO service_role;

-- ============ membership helper ============

-- SECURITY DEFINER so policies can check membership without recursing into
-- the chat_admins policies. Lives in the private schema, like is_main_admin.
CREATE OR REPLACE FUNCTION private.is_chat_admin(p_chat_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_admins AS ca
    WHERE ca.chat_id = p_chat_id AND ca.user_id = auth.uid()
  );
$function$;
REVOKE ALL ON FUNCTION private.is_chat_admin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_chat_admin(uuid) TO authenticated;

-- ============ code generation RPC ============

-- Generates a 10-character code from a 32-character unambiguous alphabet
-- (~50 bits), stores only its hash, invalidates the caller's previous
-- unused codes, and rate-limits generation to 10 codes per user per hour.
CREATE OR REPLACE FUNCTION public.create_chat_claim_code()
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

  IF (
    SELECT count(*) FROM public.chat_claim_codes AS c
    WHERE c.user_id = v_user_id AND c.created_at > now() - interval '1 hour'
  ) >= 10 THEN
    RAISE EXCEPTION 'too many claim codes; try again later' USING ERRCODE = '54000';
  END IF;

  -- Only the newest code stays valid.
  UPDATE public.chat_claim_codes AS c
  SET invalidated_at = now()
  WHERE c.user_id = v_user_id AND c.used_at IS NULL AND c.invalidated_at IS NULL;

  FOR v_attempt IN 1..5 LOOP
    -- 122 bits of randomness from a v4 UUID, mapped byte-wise onto the
    -- 32-character alphabet (256 is divisible by 32, so this is uniform).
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
      INSERT INTO public.chat_claim_codes (user_id, code_hash, expires_at)
      VALUES (
        v_user_id,
        encode(sha256(convert_to(v_code, 'UTF8')), 'hex'),
        v_expires_at
      );
      RETURN QUERY SELECT v_code, v_expires_at;
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      -- Astronomically unlikely hash collision; retry with a fresh code.
      CONTINUE;
    END;
  END LOOP;

  RAISE EXCEPTION 'could not generate a claim code' USING ERRCODE = '54000';
END;
$function$;
REVOKE ALL ON FUNCTION public.create_chat_claim_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_chat_claim_code() TO authenticated;

-- ============ ownership RLS tightening ============

-- reports: main admin, or admins of the chat the report belongs to.
DROP POLICY IF EXISTS "authenticated read reports" ON public.reports;
DROP POLICY IF EXISTS "read own chat reports" ON public.reports;
CREATE POLICY "read own chat reports" ON public.reports
FOR SELECT TO authenticated
USING (private.is_main_admin() OR private.is_chat_admin(chat_id));

-- schedules: group admins may also create rows for their own chats
-- (read/update policies already exist).
DROP POLICY IF EXISTS "group admin insert own schedules" ON public.schedules;
CREATE POLICY "group admin insert own schedules" ON public.schedules
FOR INSERT TO authenticated
WITH CHECK (private.is_chat_admin(chat_id));

-- news_items: collected headlines are platform data; with per-user sources
-- coming in slice 2 they must not be readable by every account. The
-- dashboard markets/overview pages therefore show counts only to the main
-- admin until per-chat news views exist.
DROP POLICY IF EXISTS "authenticated read news" ON public.news_items;
DROP POLICY IF EXISTS "main admin read news" ON public.news_items;
CREATE POLICY "main admin read news" ON public.news_items
FOR SELECT TO authenticated
USING (private.is_main_admin());

-- source_health: main admin only (dashboard health page).
DROP POLICY IF EXISTS "authenticated read source health" ON public.source_health;
DROP POLICY IF EXISTS "main admin read source health" ON public.source_health;
CREATE POLICY "main admin read source health" ON public.source_health
FOR SELECT TO authenticated
USING (private.is_main_admin());

-- system_logs: main admin only (dashboard logs page). Logs can contain
-- chat titles and operational detail about other users' chats.
DROP POLICY IF EXISTS "authenticated read logs" ON public.system_logs;
DROP POLICY IF EXISTS "main admin read logs" ON public.system_logs;
CREATE POLICY "main admin read logs" ON public.system_logs
FOR SELECT TO authenticated
USING (private.is_main_admin());

-- app_settings: main admin, plus the non-sensitive default_language key
-- that the dashboard settings page reads for every role. Donation text and
-- thresholds are no longer readable by group admins.
DROP POLICY IF EXISTS "authenticated read settings" ON public.app_settings;
DROP POLICY IF EXISTS "read settings" ON public.app_settings;
CREATE POLICY "read settings" ON public.app_settings
FOR SELECT TO authenticated
USING (private.is_main_admin() OR key = 'default_language');

COMMIT;
