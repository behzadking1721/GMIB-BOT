-- Phase B UX: remember that a private user tapped "Ask GMIB" so their next
-- plain message is treated as the question, without requiring /ask.
alter table public.telegram_user_preferences
  add column if not exists pending_ai_question_requested_at timestamptz;

comment on column public.telegram_user_preferences.pending_ai_question_requested_at is
  'When set, the next plain private message is an AI question. Cleared after use, cancel, or expiry in the webhook.';
