alter table public.telegram_user_preferences
  add column if not exists pending_schedule_chat_id bigint,
  add column if not exists pending_schedule_market text,
  add column if not exists pending_schedule_requested_at timestamptz;

comment on column public.telegram_user_preferences.pending_schedule_chat_id is
  'Target group/channel while an admin is choosing a custom report time.';
comment on column public.telegram_user_preferences.pending_schedule_market is
  'Market chosen before the admin sends a bare custom report time.';
comment on column public.telegram_user_preferences.pending_schedule_requested_at is
  'When the custom report-time prompt started; webhook treats it as fresh for 15 minutes.';
