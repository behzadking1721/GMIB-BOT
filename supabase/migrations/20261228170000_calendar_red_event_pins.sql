-- Red economic-calendar event pins with countdown edits.
-- Service-role worker state only; dashboard users configure the opt-in in
-- chats.alert_settings and never read/write pin rows directly.
BEGIN;

CREATE TABLE IF NOT EXISTS public.calendar_pin_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  event_key text NOT NULL,
  telegram_message_id bigint,
  event_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','pinned','pin_failed','unpinned','unpin_failed')),
  pinned_at timestamptz,
  unpinned_at timestamptz,
  last_edited_at timestamptz,
  last_attempt_at timestamptz,
  unpin_after timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chat_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_calendar_pin_messages_active
  ON public.calendar_pin_messages (status, unpin_after)
  WHERE status IN ('pending','pinned','pin_failed','unpin_failed');

ALTER TABLE public.calendar_pin_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.calendar_pin_messages FROM anon, authenticated;

COMMIT;
