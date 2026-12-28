-- GMIB Telegram news sources.
--
-- A group/channel admin can add an RSS, Atom, or news-JSON feed from the bot.
-- The source belongs to that chat (owner_chat_id), not to every user and not
-- to a dashboard profile. Bot-created selections use additive mode: GMIB
-- defaults remain active and the chat's enabled custom sources are added.
-- Existing dashboard selections keep explicit mode and exact semantics.
--
-- Activation order: apply this migration first, then deploy telegram-webhook,
-- news-collector, worker-tick, and source-validate, then merge/deploy the
-- dashboard. Rollback: deploy the previous functions/dashboard first; the new
-- columns can remain unused, or chat-owned sources can be disabled/deleted by
-- the main admin before dropping them.

BEGIN;

ALTER TABLE public.chats
  ADD COLUMN IF NOT EXISTS source_selection_mode text NOT NULL DEFAULT 'explicit'
    CHECK (source_selection_mode IN ('explicit', 'additive'));

ALTER TABLE public.news_sources
  ADD COLUMN IF NOT EXISTS owner_chat_id uuid REFERENCES public.chats(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS feed_format text NOT NULL DEFAULT 'rss'
    CHECK (feed_format IN ('rss', 'atom', 'json')),
  ADD COLUMN IF NOT EXISTS telegram_added_by bigint;

-- Global defaults are now owner_id IS NULL AND owner_chat_id IS NULL. Recreate
-- the global uniqueness indexes with that narrower predicate and add the same
-- uniqueness inside one chat-owned namespace.
DROP INDEX IF EXISTS public.idx_news_sources_global_name;
CREATE UNIQUE INDEX idx_news_sources_global_name
  ON public.news_sources (lower(name))
  WHERE owner_id IS NULL AND owner_chat_id IS NULL;
DROP INDEX IF EXISTS public.idx_news_sources_global_feed;
CREATE UNIQUE INDEX idx_news_sources_global_feed
  ON public.news_sources (feed_url)
  WHERE owner_id IS NULL AND owner_chat_id IS NULL AND feed_url IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_sources_chat_name
  ON public.news_sources (owner_chat_id, lower(name))
  WHERE owner_chat_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_sources_chat_feed
  ON public.news_sources (owner_chat_id, feed_url)
  WHERE owner_chat_id IS NOT NULL AND feed_url IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_news_sources_owner_chat_active
  ON public.news_sources (owner_chat_id, active, kind)
  WHERE owner_chat_id IS NOT NULL;

-- Pending bot flow: market first, explain the link, validate, preview, then
-- confirm. The webhook treats the state as fresh for 15 minutes and rechecks
-- Telegram admin rights before validation and again before insertion.
ALTER TABLE public.telegram_user_preferences
  ADD COLUMN IF NOT EXISTS pending_source_chat_id bigint,
  ADD COLUMN IF NOT EXISTS pending_source_market text,
  ADD COLUMN IF NOT EXISTS pending_source_url text,
  ADD COLUMN IF NOT EXISTS pending_source_name text,
  ADD COLUMN IF NOT EXISTS pending_source_format text,
  ADD COLUMN IF NOT EXISTS pending_source_language text,
  ADD COLUMN IF NOT EXISTS pending_source_latest_title text,
  ADD COLUMN IF NOT EXISTS pending_source_latest_url text,
  ADD COLUMN IF NOT EXISTS pending_source_item_count integer,
  ADD COLUMN IF NOT EXISTS pending_source_requested_at timestamptz;

-- Bot validation attempts are keyed by Telegram user; dashboard attempts keep
-- using user_id. The table remains service-role only.
ALTER TABLE public.source_validation_attempts
  ALTER COLUMN user_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS telegram_user_id bigint;
CREATE INDEX IF NOT EXISTS idx_source_validation_attempts_telegram_created
  ON public.source_validation_attempts (telegram_user_id, created_at DESC)
  WHERE telegram_user_id IS NOT NULL;

CREATE OR REPLACE FUNCTION private.can_access_source(p_source_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.news_sources AS s
    WHERE s.id = p_source_id
      AND (
        (s.owner_id IS NULL AND s.owner_chat_id IS NULL)
        OR s.owner_id = auth.uid()
        OR (s.owner_chat_id IS NOT NULL AND private.is_chat_admin(s.owner_chat_id))
        OR private.is_main_admin()
      )
  );
$function$;
REVOKE ALL ON FUNCTION private.can_access_source(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_access_source(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION private.enforce_user_source_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.owner_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.profiles AS p
       WHERE p.id = NEW.owner_id AND p.role = 'main_admin'
     )
     AND (SELECT count(*) FROM public.news_sources AS s WHERE s.owner_id = NEW.owner_id) >= 20 THEN
    RAISE EXCEPTION 'personal source limit reached (20)' USING ERRCODE = '54000';
  END IF;
  IF NEW.owner_chat_id IS NOT NULL
     AND (SELECT count(*) FROM public.news_sources AS s WHERE s.owner_chat_id = NEW.owner_chat_id) >= 20 THEN
    RAISE EXCEPTION 'chat source limit reached (20)' USING ERRCODE = '54000';
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION private.enforce_user_source_limit() FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "read global or own sources" ON public.news_sources;
CREATE POLICY "read global or own sources" ON public.news_sources
FOR SELECT TO authenticated
USING (
  (owner_id IS NULL AND owner_chat_id IS NULL)
  OR owner_id = auth.uid()
  OR (owner_chat_id IS NOT NULL AND private.is_chat_admin(owner_chat_id))
  OR private.is_main_admin()
);

DROP POLICY IF EXISTS "update own or global sources" ON public.news_sources;
CREATE POLICY "update own or global sources" ON public.news_sources
FOR UPDATE TO authenticated
USING (
  owner_id = auth.uid()
  OR (owner_chat_id IS NOT NULL AND private.is_chat_admin(owner_chat_id))
  OR private.is_main_admin()
)
WITH CHECK (
  owner_id = auth.uid()
  OR (owner_chat_id IS NOT NULL AND private.is_chat_admin(owner_chat_id))
  OR private.is_main_admin()
);

DROP POLICY IF EXISTS "delete own or global sources" ON public.news_sources;
CREATE POLICY "delete own or global sources" ON public.news_sources
FOR DELETE TO authenticated
USING (
  owner_id = auth.uid()
  OR (owner_chat_id IS NOT NULL AND private.is_chat_admin(owner_chat_id))
  OR private.is_main_admin()
);

DROP POLICY IF EXISTS "read visible source health" ON public.source_health;
CREATE POLICY "read visible source health" ON public.source_health
FOR SELECT TO authenticated
USING (
  private.is_main_admin()
  OR EXISTS (
    SELECT 1
    FROM public.news_sources AS s
    WHERE s.id = source_health.source_id
      AND (
        (s.owner_id IS NULL AND s.owner_chat_id IS NULL)
        OR s.owner_id = auth.uid()
        OR (s.owner_chat_id IS NOT NULL AND private.is_chat_admin(s.owner_chat_id))
      )
  )
);

COMMENT ON COLUMN public.chats.source_selection_mode IS
  'explicit = dashboard selection only; additive = GMIB defaults plus enabled bot/custom selections.';
COMMENT ON COLUMN public.news_sources.owner_chat_id IS
  'Chat that owns a bot-added source; null with owner_id null means GMIB default.';
COMMENT ON COLUMN public.news_sources.feed_format IS
  'Detected feed format: rss, atom, or json.';
COMMENT ON COLUMN public.telegram_user_preferences.pending_source_requested_at IS
  'When the Telegram add-source prompt started; webhook treats it as fresh for 15 minutes.';

COMMIT;
