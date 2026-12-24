-- GMIB multi-user core, slice 2: personal news sources.
--
-- Activation order: apply this migration first, then deploy source-validate,
-- news-collector and worker-tick, then merge/deploy the dashboard. The new
-- dashboard calls source-validate and reads owner_id/feed_url/chat_sources,
-- so it must not go live before this migration and the functions.
--
-- Rollback: drop chat_sources/source_validation_attempts and the new policies,
-- restore authenticated-read sources + main-admin write policies, and restore
-- the global news_items url_hash uniqueness only after resolving any
-- per-source duplicate URLs created while slice 2 was active. Personal source
-- rows can be kept disabled or deleted by the main admin.

BEGIN;

-- ============ source ownership + feed fields ============

ALTER TABLE public.news_sources
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS feed_url text,
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT 'en'
    CHECK (language IN ('fa', 'en'));

-- Existing RSS registry rows stored the feed in website. Keep website for
-- display/backward compatibility and make feed_url the collector's input.
UPDATE public.news_sources
SET feed_url = website
WHERE kind = 'rss' AND feed_url IS NULL AND website IS NOT NULL;

-- A name/feed only has to be unique inside one owner's namespace. Two users
-- may independently add the same public feed; global defaults stay unique.
ALTER TABLE public.news_sources DROP CONSTRAINT IF EXISTS news_sources_name_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_sources_global_name
  ON public.news_sources (lower(name)) WHERE owner_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_sources_owner_name
  ON public.news_sources (owner_id, lower(name)) WHERE owner_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_sources_global_feed
  ON public.news_sources (feed_url) WHERE owner_id IS NULL AND feed_url IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_sources_owner_feed
  ON public.news_sources (owner_id, feed_url) WHERE owner_id IS NOT NULL AND feed_url IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_news_sources_owner_active
  ON public.news_sources (owner_id, active, kind);

-- Per-source dedup: the same article URL collected from a private source and
-- a global source must remain two rows, otherwise ownership of the surviving
-- row would either leak private news into default chats or hide global news
-- from a private-source-only chat.
ALTER TABLE public.news_items DROP CONSTRAINT IF EXISTS news_items_url_hash_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_news_items_source_url_hash
  ON public.news_items (source_id, url_hash);

-- ============ per-chat selections ============

CREATE TABLE IF NOT EXISTS public.chat_sources (
  chat_id uuid NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES public.news_sources(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, source_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_sources_source
  ON public.chat_sources (source_id, chat_id);
ALTER TABLE public.chat_sources ENABLE ROW LEVEL SECURITY;

-- Validation attempts are service-role only; source-validate uses them for a
-- per-user rate limit without exposing operational data to clients.
CREATE TABLE IF NOT EXISTS public.source_validation_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_source_validation_attempts_user_created
  ON public.source_validation_attempts (user_id, created_at DESC);
ALTER TABLE public.source_validation_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.source_validation_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL PRIVILEGES ON TABLE public.source_validation_attempts TO service_role;

-- ============ helpers + limits ============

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
      AND (s.owner_id IS NULL OR s.owner_id = auth.uid() OR private.is_main_admin())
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
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS enforce_user_source_limit_trigger ON public.news_sources;
CREATE TRIGGER enforce_user_source_limit_trigger
BEFORE INSERT ON public.news_sources
FOR EACH ROW EXECUTE FUNCTION private.enforce_user_source_limit();

-- ============ news_sources RLS ============
-- Creation is deliberately not granted to authenticated clients: the
-- source-validate Edge Function verifies the JWT, validates the feed, then
-- inserts with service role and owner_id taken from the token. Direct client
-- inserts would bypass feed validation. Clients may toggle/edit safe fields
-- and delete their own rows under the policies + column grants below.

DROP POLICY IF EXISTS "authenticated read sources" ON public.news_sources;
DROP POLICY IF EXISTS "read global or own sources" ON public.news_sources;
CREATE POLICY "read global or own sources" ON public.news_sources
FOR SELECT TO authenticated
USING (owner_id IS NULL OR owner_id = auth.uid() OR private.is_main_admin());

DROP POLICY IF EXISTS "main admin insert sources" ON public.news_sources;
DROP POLICY IF EXISTS "main admin update sources" ON public.news_sources;
DROP POLICY IF EXISTS "update own or global sources" ON public.news_sources;
CREATE POLICY "update own or global sources" ON public.news_sources
FOR UPDATE TO authenticated
USING (owner_id = auth.uid() OR private.is_main_admin())
WITH CHECK (owner_id = auth.uid() OR private.is_main_admin());

DROP POLICY IF EXISTS "main admin delete sources" ON public.news_sources;
DROP POLICY IF EXISTS "delete own or global sources" ON public.news_sources;
CREATE POLICY "delete own or global sources" ON public.news_sources
FOR DELETE TO authenticated
USING (owner_id = auth.uid() OR private.is_main_admin());

REVOKE INSERT, UPDATE ON TABLE public.news_sources FROM authenticated;
GRANT SELECT, DELETE ON TABLE public.news_sources TO authenticated;
-- feed_url/owner_id/kind are intentionally absent: changing a feed requires
-- deleting and re-adding through validated creation, so a client cannot point
-- an approved source at an unvalidated/private URL after the fact.
GRANT UPDATE (name, category, language, status, reliability, active)
  ON TABLE public.news_sources TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.news_sources TO service_role;

-- ============ chat_sources RLS ============

DROP POLICY IF EXISTS "read own chat sources" ON public.chat_sources;
CREATE POLICY "read own chat sources" ON public.chat_sources
FOR SELECT TO authenticated
USING (private.is_main_admin() OR private.is_chat_admin(chat_id));

DROP POLICY IF EXISTS "insert own chat sources" ON public.chat_sources;
CREATE POLICY "insert own chat sources" ON public.chat_sources
FOR INSERT TO authenticated
WITH CHECK (
  (private.is_main_admin() OR private.is_chat_admin(chat_id))
  AND private.can_access_source(source_id)
);

DROP POLICY IF EXISTS "update own chat sources" ON public.chat_sources;
CREATE POLICY "update own chat sources" ON public.chat_sources
FOR UPDATE TO authenticated
USING (private.is_main_admin() OR private.is_chat_admin(chat_id))
WITH CHECK (
  (private.is_main_admin() OR private.is_chat_admin(chat_id))
  AND private.can_access_source(source_id)
);

DROP POLICY IF EXISTS "delete own chat sources" ON public.chat_sources;
CREATE POLICY "delete own chat sources" ON public.chat_sources
FOR DELETE TO authenticated
USING (private.is_main_admin() OR private.is_chat_admin(chat_id));

REVOKE ALL PRIVILEGES ON TABLE public.chat_sources FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.chat_sources TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.chat_sources TO service_role;

-- ============ source health visibility ============
-- Owners see health for their own sources; global/default health remains a
-- main-admin operational view. news_items/system_logs stay main-admin only.

DROP POLICY IF EXISTS "main admin read source health" ON public.source_health;
DROP POLICY IF EXISTS "read own source health" ON public.source_health;
CREATE POLICY "read own source health" ON public.source_health
FOR SELECT TO authenticated
USING (
  private.is_main_admin()
  OR EXISTS (
    SELECT 1 FROM public.news_sources AS s
    WHERE s.id = source_health.source_id AND s.owner_id = auth.uid()
  )
);

COMMIT;
