-- GMIB slice 8: voluntary donations (Telegram Stars + optional external link).
--
-- Product invariants enforced by the application and documented in
-- docs/donations.md:
--   * every GMIB feature remains free; donations unlock no perk;
--   * donation prompts live only in private chat, never under reports/alerts;
--   * Stars invoices are private-chat, single-use, currency XTR;
--   * pre-checkout and successful-payment updates are idempotent;
--   * only the main admin can read the payment ledger in the dashboard;
--   * group admins and ordinary authenticated users cannot read payments.
--
-- Activation order: apply this migration first, deploy worker-tick (main-admin
-- refund action), then deploy telegram-webhook (support/invoice/payment
-- handlers), then merge/deploy the dashboard. Do not enable Stars in the
-- dashboard until the webhook with pre_checkout_query handling is live.
--
-- Rollback: disable Stars/external link first, redeploy the previous
-- webhook/worker/dashboard, and only then consider dropping the RPCs/table.
-- Keep the ledger if any real payment was recorded; it is needed for refunds
-- and reconciliation.

BEGIN;

-- Custom-amount state for the private-chat flow. It expires in the webhook
-- after 15 minutes and contains no payment data.
ALTER TABLE public.telegram_user_preferences
  ADD COLUMN IF NOT EXISTS pending_donation_requested_at timestamptz;

CREATE TABLE IF NOT EXISTS public.donation_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_payload text NOT NULL UNIQUE
    CHECK (char_length(invoice_payload) BETWEEN 1 AND 128),
  telegram_user_id bigint NOT NULL CHECK (telegram_user_id > 0),
  private_chat_id bigint NOT NULL CHECK (private_chat_id > 0),
  amount_stars integer NOT NULL CHECK (amount_stars BETWEEN 1 AND 10000),
  currency text NOT NULL DEFAULT 'XTR' CHECK (currency = 'XTR'),
  language text NOT NULL DEFAULT 'fa' CHECK (language IN ('fa', 'en')),
  status text NOT NULL DEFAULT 'created' CHECK (status IN (
    'created',
    'invoice_sent',
    'pre_checkout_approved',
    'paid',
    'refund_requested',
    'refund_processing',
    'refunded',
    'failed',
    'expired'
  )),
  telegram_invoice_message_id bigint,
  pre_checkout_query_id text CHECK (
    pre_checkout_query_id IS NULL OR char_length(pre_checkout_query_id) <= 255
  ),
  telegram_payment_charge_id text CHECK (
    telegram_payment_charge_id IS NULL OR
    char_length(telegram_payment_charge_id) BETWEEN 1 AND 255
  ),
  provider_payment_charge_id text CHECK (
    provider_payment_charge_id IS NULL OR
    char_length(provider_payment_charge_id) <= 255
  ),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  invoice_sent_at timestamptz,
  pre_checkout_approved_at timestamptz,
  paid_at timestamptz,
  refund_requested_at timestamptz,
  refund_claimed_at timestamptz,
  refunded_at timestamptz,
  refund_admin_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  refund_attempt_count integer NOT NULL DEFAULT 0 CHECK (refund_attempt_count >= 0),
  last_error text CHECK (last_error IS NULL OR char_length(last_error) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (private_chat_id = telegram_user_id),
  CHECK (
    status NOT IN ('paid', 'refund_requested', 'refund_processing', 'refunded')
    OR telegram_payment_charge_id IS NOT NULL
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_donation_payments_charge_id
  ON public.donation_payments (telegram_payment_charge_id)
  WHERE telegram_payment_charge_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_donation_payments_user_created
  ON public.donation_payments (telegram_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_donation_payments_status_created
  ON public.donation_payments (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_donation_payments_refund_queue
  ON public.donation_payments (refund_requested_at)
  WHERE status IN ('refund_requested', 'refund_processing');

CREATE OR REPLACE FUNCTION private.touch_donation_payment()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $function$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS donation_payments_touch ON public.donation_payments;
CREATE TRIGGER donation_payments_touch
  BEFORE UPDATE ON public.donation_payments
  FOR EACH ROW EXECUTE FUNCTION private.touch_donation_payment();

ALTER TABLE public.donation_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.donation_payments
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.donation_payments TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.donation_payments TO service_role;

DROP POLICY IF EXISTS "main admin read donation payments"
  ON public.donation_payments;
CREATE POLICY "main admin read donation payments"
  ON public.donation_payments
  FOR SELECT TO authenticated
  USING (private.is_main_admin());

-- Dashboard settings writes were policy-protected but lacked table grants.
-- Grant insert/update only; existing RLS policies still restrict writes to
-- the main admin, and authenticated users still cannot delete settings.
GRANT INSERT, UPDATE ON TABLE public.app_settings TO authenticated;

-- Seed only non-sensitive defaults. donation_stars_enabled and
-- donation_external_url are deliberately absent: absent dashboard values let
-- GMIB_DONATION_STARS_ENABLED / GMIB_DONATION_EXTERNAL_URL act as fallbacks,
-- while an explicitly saved dashboard value (including blank external URL)
-- wins. Stars therefore stay off until the main admin enables them or the
-- deployment explicitly sets the env fallback.
INSERT INTO public.app_settings (key, value)
VALUES
  (
    'donation_text_fa',
    '"اگر GMIB برایت مفید است، می‌توانی داوطلبانه از ادامه‌اش حمایت کنی. همه قابلیت‌ها برای همه رایگان می‌مانند و حمایت هیچ مزیت یا دسترسی اضافه‌ای نمی‌دهد."'::jsonb
  ),
  (
    'donation_text_en',
    '"If GMIB is useful to you, you can voluntarily support its continued development. Every feature stays free for everyone, and support gives no extra access or advantage."'::jsonb
  ),
  ('donation_suggested_amounts', '[25, 50, 100, 250]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Create one private-chat invoice intent before sendInvoice is called. The
-- advisory lock + recent-intent counts bound invoice spam per Telegram user.
CREATE OR REPLACE FUNCTION public.create_donation_intent(
  p_telegram_user_id bigint,
  p_private_chat_id bigint,
  p_amount_stars integer,
  p_language text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_now timestamptz := now();
  v_hour_count integer;
  v_day_count integer;
  v_id uuid := gen_random_uuid();
  v_payload text;
BEGIN
  IF p_telegram_user_id IS NULL OR p_telegram_user_id <= 0
     OR p_private_chat_id IS NULL OR p_private_chat_id <> p_telegram_user_id THEN
    RAISE EXCEPTION 'donation invoices are private-chat only' USING ERRCODE = '22023';
  END IF;
  IF p_amount_stars IS NULL OR p_amount_stars < 1 OR p_amount_stars > 10000 THEN
    RAISE EXCEPTION 'invalid donation amount' USING ERRCODE = '22023';
  END IF;
  IF p_language NOT IN ('fa', 'en') THEN
    RAISE EXCEPTION 'invalid donation language' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-donation:' || p_telegram_user_id::text, 0)
  );

  UPDATE public.donation_payments
  SET status = 'expired'
  WHERE telegram_user_id = p_telegram_user_id
    AND status IN ('created', 'invoice_sent', 'pre_checkout_approved')
    AND expires_at <= v_now;

  SELECT
    count(*) FILTER (WHERE created_at > v_now - interval '1 hour'),
    count(*)
  INTO v_hour_count, v_day_count
  FROM public.donation_payments
  WHERE telegram_user_id = p_telegram_user_id
    AND created_at > v_now - interval '24 hours';

  IF v_hour_count >= 10 OR v_day_count >= 30 THEN
    RETURN pg_catalog.jsonb_build_object(
      'allowed', false,
      'reason', 'rate_limited'
    );
  END IF;

  v_payload := 'gmibdon1:' || v_id::text;
  INSERT INTO public.donation_payments (
    id, invoice_payload, telegram_user_id, private_chat_id,
    amount_stars, currency, language, status, expires_at
  ) VALUES (
    v_id, v_payload, p_telegram_user_id, p_private_chat_id,
    p_amount_stars, 'XTR', p_language, 'created', v_now + interval '24 hours'
  );

  RETURN pg_catalog.jsonb_build_object(
    'allowed', true,
    'id', v_id,
    'invoice_payload', v_payload,
    'amount_stars', p_amount_stars,
    'status', 'created',
    'expires_at', v_now + interval '24 hours'
  );
END;
$function$;

-- Atomically approve exactly one pre-checkout query for an intent. Telegram
-- requires an answer within 10 seconds; the webhook calls this first and
-- fails closed (rejects) on any database/config problem.
CREATE OR REPLACE FUNCTION public.approve_donation_pre_checkout(
  p_invoice_payload text,
  p_telegram_user_id bigint,
  p_amount_stars integer,
  p_currency text,
  p_pre_checkout_query_id text,
  p_stars_enabled boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_payment public.donation_payments%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  IF p_invoice_payload IS NULL OR char_length(p_invoice_payload) > 128
     OR p_pre_checkout_query_id IS NULL
     OR char_length(p_pre_checkout_query_id) NOT BETWEEN 1 AND 255 THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'invalid_query');
  END IF;

  SELECT * INTO v_payment
  FROM public.donation_payments
  WHERE invoice_payload = p_invoice_payload
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'unknown_invoice');
  END IF;

  -- Idempotent retry of the exact query Telegram already sent us.
  IF v_payment.status = 'pre_checkout_approved'
     AND v_payment.pre_checkout_query_id = p_pre_checkout_query_id
     AND v_payment.telegram_user_id = p_telegram_user_id
     AND v_payment.amount_stars = p_amount_stars
     AND v_payment.currency = p_currency THEN
    RETURN pg_catalog.jsonb_build_object(
      'approved', true, 'duplicate', true, 'id', v_payment.id,
      'amount_stars', v_payment.amount_stars, 'language', v_payment.language
    );
  END IF;

  IF v_payment.status IN ('paid', 'refund_requested', 'refund_processing', 'refunded') THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'already_paid');
  END IF;
  IF v_payment.status = 'pre_checkout_approved' THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'already_processing');
  END IF;
  IF v_payment.status NOT IN ('created', 'invoice_sent') THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'expired');
  END IF;
  IF v_payment.expires_at <= v_now THEN
    UPDATE public.donation_payments SET status = 'expired' WHERE id = v_payment.id;
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'expired');
  END IF;
  IF p_stars_enabled IS DISTINCT FROM true THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'disabled');
  END IF;
  IF v_payment.telegram_user_id <> p_telegram_user_id THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'user_mismatch');
  END IF;
  IF p_currency <> 'XTR' OR v_payment.currency <> 'XTR' THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'currency_mismatch');
  END IF;
  IF p_amount_stars IS NULL OR p_amount_stars <> v_payment.amount_stars THEN
    RETURN pg_catalog.jsonb_build_object('approved', false, 'reason', 'amount_mismatch');
  END IF;

  UPDATE public.donation_payments
  SET status = 'pre_checkout_approved',
      pre_checkout_query_id = p_pre_checkout_query_id,
      pre_checkout_approved_at = v_now,
      last_error = NULL
  WHERE id = v_payment.id;

  RETURN pg_catalog.jsonb_build_object(
    'approved', true, 'duplicate', false, 'id', v_payment.id,
    'amount_stars', v_payment.amount_stars, 'language', v_payment.language
  );
END;
$function$;

-- Record successful_payment idempotently by invoice payload and Telegram
-- charge id. If money moved for an unknown payload, capture an orphan paid
-- row for reconciliation instead of losing the payment record.
CREATE OR REPLACE FUNCTION public.record_donation_success(
  p_invoice_payload text,
  p_telegram_user_id bigint,
  p_private_chat_id bigint,
  p_amount_stars integer,
  p_currency text,
  p_telegram_payment_charge_id text,
  p_provider_payment_charge_id text,
  p_language text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_payment public.donation_payments%ROWTYPE;
  v_charge_payment public.donation_payments%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  IF p_invoice_payload IS NULL OR char_length(p_invoice_payload) NOT BETWEEN 1 AND 128
     OR p_telegram_user_id IS NULL OR p_telegram_user_id <= 0
     OR p_private_chat_id IS NULL OR p_private_chat_id <> p_telegram_user_id
     OR p_amount_stars IS NULL OR p_amount_stars < 1 OR p_amount_stars > 10000
     OR p_currency <> 'XTR'
     OR p_telegram_payment_charge_id IS NULL
     OR char_length(p_telegram_payment_charge_id) NOT BETWEEN 1 AND 255
     OR p_language NOT IN ('fa', 'en') THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'conflict', 'reason', 'invalid_payment');
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-donation-payload:' || p_invoice_payload, 0)
  );
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib-donation-charge:' || p_telegram_payment_charge_id, 0)
  );

  SELECT * INTO v_charge_payment
  FROM public.donation_payments
  WHERE telegram_payment_charge_id = p_telegram_payment_charge_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_charge_payment.invoice_payload = p_invoice_payload
       AND v_charge_payment.telegram_user_id = p_telegram_user_id
       AND v_charge_payment.amount_stars = p_amount_stars THEN
      RETURN pg_catalog.jsonb_build_object(
        'outcome', 'duplicate', 'id', v_charge_payment.id,
        'amount_stars', v_charge_payment.amount_stars,
        'language', v_charge_payment.language,
        'status', v_charge_payment.status
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object('outcome', 'conflict', 'reason', 'charge_reused');
  END IF;

  SELECT * INTO v_payment
  FROM public.donation_payments
  WHERE invoice_payload = p_invoice_payload
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.donation_payments (
      invoice_payload, telegram_user_id, private_chat_id, amount_stars,
      currency, language, status, telegram_payment_charge_id,
      provider_payment_charge_id, paid_at, expires_at
    ) VALUES (
      p_invoice_payload, p_telegram_user_id, p_private_chat_id, p_amount_stars,
      'XTR', p_language, 'paid', p_telegram_payment_charge_id,
      NULLIF(left(COALESCE(p_provider_payment_charge_id, ''), 255), ''),
      v_now, v_now
    )
    RETURNING * INTO v_payment;

    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'recorded', 'orphan', true, 'id', v_payment.id,
      'amount_stars', v_payment.amount_stars, 'language', v_payment.language,
      'status', v_payment.status
    );
  END IF;

  IF v_payment.telegram_user_id <> p_telegram_user_id
     OR v_payment.private_chat_id <> p_private_chat_id
     OR v_payment.amount_stars <> p_amount_stars
     OR v_payment.currency <> p_currency THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'conflict', 'reason', 'payment_mismatch');
  END IF;

  IF v_payment.status IN ('paid', 'refund_requested', 'refund_processing', 'refunded') THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'conflict', 'reason', 'already_paid');
  END IF;

  -- Even if the intent had expired/failed locally, Telegram's
  -- successful_payment means Stars moved; record the paid state.
  UPDATE public.donation_payments
  SET status = 'paid',
      telegram_payment_charge_id = p_telegram_payment_charge_id,
      provider_payment_charge_id =
        NULLIF(left(COALESCE(p_provider_payment_charge_id, ''), 255), ''),
      paid_at = v_now,
      last_error = NULL
  WHERE id = v_payment.id
  RETURNING * INTO v_payment;

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'recorded', 'orphan', false, 'id', v_payment.id,
    'amount_stars', v_payment.amount_stars, 'language', v_payment.language,
    'status', v_payment.status
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.request_donation_refund(
  p_payment_id uuid,
  p_telegram_user_id bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_payment public.donation_payments%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_payment
  FROM public.donation_payments
  WHERE id = p_payment_id AND telegram_user_id = p_telegram_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;
  IF v_payment.status = 'refund_requested' THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'already_requested', 'id', v_payment.id,
      'amount_stars', v_payment.amount_stars, 'language', v_payment.language
    );
  END IF;
  IF v_payment.status = 'refunded' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'already_refunded', 'id', v_payment.id);
  END IF;
  IF v_payment.status <> 'paid' OR v_payment.paid_at IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_refundable', 'status', v_payment.status);
  END IF;
  IF v_payment.paid_at < v_now - interval '30 days' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'too_old', 'id', v_payment.id);
  END IF;

  UPDATE public.donation_payments
  SET status = 'refund_requested', refund_requested_at = v_now
  WHERE id = v_payment.id;

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'requested', 'id', v_payment.id,
    'amount_stars', v_payment.amount_stars, 'language', v_payment.language
  );
END;
$function$;

-- Claim a refund before calling Telegram so two dashboard clicks cannot both
-- call refundStarPayment. A stale processing claim (>10 minutes) may be
-- retried; Telegram's already-refunded response is then reconciled as success.
CREATE OR REPLACE FUNCTION public.claim_donation_refund(
  p_payment_id uuid,
  p_admin_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_payment public.donation_payments%ROWTYPE;
  v_now timestamptz := now();
BEGIN
  SELECT * INTO v_payment
  FROM public.donation_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;
  IF v_payment.status = 'refunded' THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'already_refunded', 'id', v_payment.id,
      'amount_stars', v_payment.amount_stars, 'language', v_payment.language
    );
  END IF;
  IF v_payment.status = 'refund_processing'
     AND v_payment.refund_claimed_at IS NOT NULL
     AND v_payment.refund_claimed_at > v_now - interval '10 minutes' THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'processing', 'id', v_payment.id);
  END IF;
  IF v_payment.status NOT IN ('paid', 'refund_requested', 'refund_processing')
     OR v_payment.telegram_payment_charge_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'not_refundable', 'id', v_payment.id, 'status', v_payment.status
    );
  END IF;

  UPDATE public.donation_payments
  SET status = 'refund_processing',
      refund_claimed_at = v_now,
      refund_admin_id = p_admin_user_id,
      refund_attempt_count = refund_attempt_count + 1,
      last_error = NULL
  WHERE id = v_payment.id
  RETURNING * INTO v_payment;

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'claimed', 'id', v_payment.id,
    'telegram_user_id', v_payment.telegram_user_id,
    'telegram_payment_charge_id', v_payment.telegram_payment_charge_id,
    'amount_stars', v_payment.amount_stars,
    'language', v_payment.language
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_donation_refund(
  p_payment_id uuid,
  p_admin_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_payment public.donation_payments%ROWTYPE;
BEGIN
  SELECT * INTO v_payment
  FROM public.donation_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_found');
  END IF;
  IF v_payment.status = 'refunded' THEN
    RETURN pg_catalog.jsonb_build_object(
      'outcome', 'already_refunded', 'id', v_payment.id,
      'amount_stars', v_payment.amount_stars, 'language', v_payment.language
    );
  END IF;
  IF v_payment.status NOT IN ('paid', 'refund_requested', 'refund_processing') THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_refundable', 'status', v_payment.status);
  END IF;

  UPDATE public.donation_payments
  SET status = 'refunded',
      refunded_at = now(),
      refund_admin_id = COALESCE(p_admin_user_id, refund_admin_id),
      last_error = NULL
  WHERE id = v_payment.id
  RETURNING * INTO v_payment;

  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'refunded', 'id', v_payment.id,
    'telegram_user_id', v_payment.telegram_user_id,
    'amount_stars', v_payment.amount_stars,
    'language', v_payment.language
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fail_donation_refund(
  p_payment_id uuid,
  p_error text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_payment public.donation_payments%ROWTYPE;
BEGIN
  UPDATE public.donation_payments
  SET status = 'refund_requested',
      refund_requested_at = COALESCE(refund_requested_at, now()),
      refund_claimed_at = NULL,
      last_error = left(COALESCE(NULLIF(p_error, ''), 'refund failed'), 1000)
  WHERE id = p_payment_id AND status = 'refund_processing'
  RETURNING * INTO v_payment;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'not_processing');
  END IF;
  RETURN pg_catalog.jsonb_build_object(
    'outcome', 'released', 'id', v_payment.id, 'status', v_payment.status
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.create_donation_intent(bigint, bigint, integer, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_donation_pre_checkout(text, bigint, integer, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_donation_success(text, bigint, bigint, integer, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.request_donation_refund(uuid, bigint)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_donation_refund(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_donation_refund(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_donation_refund(uuid, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_donation_intent(bigint, bigint, integer, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.approve_donation_pre_checkout(text, bigint, integer, text, text, boolean)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.record_donation_success(text, bigint, bigint, integer, text, text, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.request_donation_refund(uuid, bigint)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_donation_refund(uuid, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_donation_refund(uuid, uuid)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_donation_refund(uuid, text)
  TO service_role;

COMMIT;
