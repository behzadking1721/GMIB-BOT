-- GMIB slice 4: Telegram-first onboarding.
--
-- What this does:
--   1. Adds onboarding state to chats. Existing chats default to 'legacy'
--      and are not moved into onboarding or given new schedules. Only chats
--      registered by the new webhook are inserted as 'pending'.
--   2. Adds asset_preferences so gold/oil choices can share the existing
--      commodities report type without pretending they are separate types.
--   3. Allows two daily schedule rows per report type (08:00 and 20:00)
--      by replacing UNIQUE(chat_id, report_type) with
--      UNIQUE(chat_id, report_type, time_of_day). Existing rows are kept.
--   4. Adds a service-role-only onboarding event ledger for idempotent
--      welcome/inference notifications and callback de-duplication.
--   5. Adds a purpose to claim codes and a channel-code RPC. A channel code
--      can only be consumed in private chat after the webhook verifies the
--      sender is a creator/administrator of that exact channel.
--
-- Activation order: apply this migration first, then deploy
-- telegram-webhook and worker-tick (with _shared/onboarding.ts), then merge
-- the dashboard. The new dashboard reads onboarding columns and writes
-- schedules with the three-column conflict target, so it must not go live
-- before this migration.
--
-- Rollback: redeploy the previous functions/dashboard first. The added
-- columns/table can remain harmlessly. Restoring the old two-column unique
-- constraint requires first deleting/merging duplicate report-type rows,
-- so do not do that automatically.

BEGIN;

ALTER TABLE public.chats
  ADD COLUMN IF NOT EXISTS onboarding_status text NOT NULL DEFAULT 'legacy'
    CHECK (onboarding_status IN ('legacy', 'pending', 'inferred', 'completed', 'disabled')),
  ADD COLUMN IF NOT EXISTS onboarding_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS onboarding_completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS onboarding_notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS onboarding_timeout_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS inferred_choices jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS asset_preferences jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS bot_status text,
  ADD COLUMN IF NOT EXISTS setup_message_id bigint;

ALTER TABLE public.chats
  DROP CONSTRAINT IF EXISTS chats_inferred_choices_valid;
ALTER TABLE public.chats
  ADD CONSTRAINT chats_inferred_choices_valid CHECK (
    jsonb_typeof(inferred_choices) = 'array'
    AND inferred_choices <@ '["crypto","forex","gold","oil"]'::jsonb
  );

ALTER TABLE public.chats
  DROP CONSTRAINT IF EXISTS chats_asset_preferences_valid;
ALTER TABLE public.chats
  ADD CONSTRAINT chats_asset_preferences_valid CHECK (
    jsonb_typeof(asset_preferences) = 'object'
    AND (
      NOT (asset_preferences ? 'commodities')
      OR (
        jsonb_typeof(asset_preferences -> 'commodities') = 'array'
        AND (asset_preferences -> 'commodities') <@ '["gold","oil"]'::jsonb
      )
    )
  );

CREATE INDEX IF NOT EXISTS idx_chats_onboarding_pending
  ON public.chats (onboarding_started_at)
  WHERE onboarding_status = 'pending';

-- Two report times per market for new chats; existing schedule rows and
-- their enabled/time values are untouched.
ALTER TABLE public.schedules
  DROP CONSTRAINT IF EXISTS schedules_chat_id_report_type_key;
CREATE UNIQUE INDEX IF NOT EXISTS schedules_chat_report_time_key
  ON public.schedules (chat_id, report_type, time_of_day);

-- Idempotency ledger. dedupe_key examples:
--   welcome:<chat uuid>, channel-dm:<chat uuid>:<telegram user id>,
--   inference-notification:<chat uuid>, callback:<callback query id>.
CREATE TABLE IF NOT EXISTS public.chat_onboarding_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid REFERENCES public.chats(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  telegram_user_id bigint,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_onboarding_events_chat_created
  ON public.chat_onboarding_events (chat_id, created_at DESC);
ALTER TABLE public.chat_onboarding_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.chat_onboarding_events
  FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.chat_onboarding_events TO service_role;

-- Claim-code purpose. Existing codes remain group codes.
ALTER TABLE public.chat_claim_codes
  ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'group'
    CHECK (purpose IN ('group', 'channel'));

-- Shared code generator. The public no-argument RPC keeps its existing
-- behavior for group claim; the one-argument overload is used by the
-- dashboard channel-claim card.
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
  IF p_purpose NOT IN ('group', 'channel') THEN
    RAISE EXCEPTION 'invalid claim purpose' USING ERRCODE = '22023';
  END IF;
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
REVOKE ALL ON FUNCTION private.create_chat_claim_code(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_chat_claim_code()
RETURNS TABLE (code text, expires_at timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT * FROM private.create_chat_claim_code('group');
$function$;
REVOKE ALL ON FUNCTION public.create_chat_claim_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_chat_claim_code() TO authenticated;

CREATE OR REPLACE FUNCTION public.create_chat_claim_code(p_purpose text)
RETURNS TABLE (code text, expires_at timestamptz)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT * FROM private.create_chat_claim_code(p_purpose);
$function$;
REVOKE ALL ON FUNCTION public.create_chat_claim_code(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_chat_claim_code(text) TO authenticated;

COMMIT;
