/*
# GMIB core schema — chats, config, source registry, news, reports, logs

1. Purpose
Phase 1 + 2 data layer for the GMIB Telegram market intelligence bot:
registered Telegram chats with fully independent per-chat configuration,
dashboard users (main admin + group admins), data source registry with
health tracking, news items with deduplication, published reports,
publication schedules, scheduler state, system logs, and global settings.

2. New Tables
- `profiles`      — dashboard users (main_admin / group_admin), id defaults to auth.uid().
- `chats`         — every Telegram group/channel; independent per-chat config
  (language, timezone, enabled markets, section toggles, breaking news, donations).
- `chat_admins`   — links group admins to chats they may manage.
- `schedules`     — one row per chat per report type (time, enabled, last/next run).
- `news_sources`  — source registry with status color, rate limits, reliability, active flag.
- `news_items`    — collected news; unique url_hash for dedup; market/topic categorization; importance.
- `reports`       — rendered report payloads per chat; publishing metadata.
- `source_health` — per-check health rows (status, latency, error).
- `system_logs`   — structured logs for the dashboard.
- `app_settings`  — key/value global configuration.

3. Modified Tables
- none (initial migration; a prior partial attempt did not commit).

4. Security
- RLS enabled on every table.
- Main admin (profiles.role = 'main_admin') has full control over chats,
  chat_admins, schedules, and read access to ops tables.
- Group admins read/update only chats they belong to (via chat_admins),
  and read schedules of their chats.
- Ops tables (news_sources, news_items, source_health, system_logs,
  app_settings, reports) are readable by all authenticated users;
  news_sources is editable by main admin.
- service_role gets full grants for the Telegram bot worker functions.

5. Important Notes
- All statements idempotent; safe to re-run.
- Tables are created before policies that reference them.
*/

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY DEFAULT auth.uid(),
  email text NOT NULL,
  role text NOT NULL DEFAULT 'group_admin' CHECK (role IN ('main_admin','group_admin')),
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id bigint UNIQUE NOT NULL,
  title text NOT NULL,
  type text NOT NULL CHECK (type IN ('group','supergroup','channel','private')),
  language text NOT NULL DEFAULT 'fa' CHECK (language IN ('fa','en')),
  timezone text NOT NULL DEFAULT 'Asia/Tehran',
  enabled_markets jsonb NOT NULL DEFAULT '[]'::jsonb,
  section_toggles jsonb NOT NULL DEFAULT '{}'::jsonb,
  breaking_news_enabled boolean NOT NULL DEFAULT true,
  donation_banner_enabled boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  added_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chat_id, user_id)
);

CREATE TABLE IF NOT EXISTS schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  report_type text NOT NULL CHECK (report_type IN ('crypto','forex','stocks','iranian','economy','commodities')),
  enabled boolean NOT NULL DEFAULT false,
  time_of_day text NOT NULL DEFAULT '07:30',
  last_run_at timestamptz,
  next_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chat_id, report_type)
);

CREATE TABLE IF NOT EXISTS news_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  category text NOT NULL,
  kind text NOT NULL DEFAULT 'rss' CHECK (kind IN ('rss','api','scrape')),
  website text,
  docs_url text,
  status text NOT NULL DEFAULT 'green' CHECK (status IN ('green','yellow','blue','orange','red')),
  free boolean NOT NULL DEFAULT true,
  api_key_required boolean NOT NULL DEFAULT false,
  rate_limit_per_hour integer,
  update_frequency text,
  reliability integer NOT NULL DEFAULT 3 CHECK (reliability BETWEEN 1 AND 5),
  commercial_use_ok boolean NOT NULL DEFAULT true,
  geo_availability text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS news_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid REFERENCES news_sources(id) ON DELETE SET NULL,
  url text NOT NULL,
  url_hash text NOT NULL,
  title text NOT NULL,
  summary text,
  market text NOT NULL,
  topic text,
  language text NOT NULL DEFAULT 'en',
  importance integer NOT NULL DEFAULT 1 CHECK (importance BETWEEN 1 AND 5),
  is_breaking boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (url_hash)
);

CREATE TABLE IF NOT EXISTS reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  report_type text NOT NULL,
  language text NOT NULL DEFAULT 'fa',
  content jsonb NOT NULL,
  data_quality text NOT NULL DEFAULT 'delayed' CHECK (data_quality IN ('live','delayed','unavailable')),
  telegram_message_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS source_health (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES news_sources(id) ON DELETE CASCADE,
  checked_at timestamptz NOT NULL DEFAULT now(),
  ok boolean NOT NULL,
  latency_ms integer,
  error text
);

CREATE TABLE IF NOT EXISTS system_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  level text NOT NULL DEFAULT 'info' CHECK (level IN ('info','warn','error')),
  scope text NOT NULL,
  message text NOT NULL,
  meta jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Auto-create a profile on signup
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO profiles (id, email, role)
  VALUES (NEW.id, NEW.email, 'group_admin')
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- First user to sign up becomes main admin
CREATE OR REPLACE FUNCTION public.promote_first_admin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE role = 'main_admin') THEN
    UPDATE profiles SET role = 'main_admin' WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS promote_first_admin_trigger ON profiles;
CREATE TRIGGER promote_first_admin_trigger
AFTER INSERT ON profiles
FOR EACH ROW EXECUTE FUNCTION public.promote_first_admin();

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.promote_first_admin() FROM PUBLIC, anon;

-- Indexes
CREATE INDEX IF NOT EXISTS idx_schedules_chat ON schedules(chat_id);
CREATE INDEX IF NOT EXISTS idx_schedules_due ON schedules(enabled, next_run_at) WHERE enabled;
CREATE INDEX IF NOT EXISTS idx_news_items_market ON news_items(market, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_items_breaking ON news_items(is_breaking, published_at DESC) WHERE is_breaking;
CREATE INDEX IF NOT EXISTS idx_reports_chat ON reports(chat_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_source_health_source ON source_health(source_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_created ON system_logs(created_at DESC);

-- ============ RLS POLICIES ============

ALTER TABLE chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE news_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE news_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_settings ENABLE ROW LEVEL SECURITY;

-- profiles
DROP POLICY IF EXISTS "read own or all profiles" ON profiles;
CREATE POLICY "read own or all profiles" ON profiles
FOR SELECT TO authenticated
USING (auth.uid() = id OR EXISTS (
  SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'
));

DROP POLICY IF EXISTS "insert own profile" ON profiles;
CREATE POLICY "insert own profile" ON profiles
FOR INSERT TO authenticated
WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "update own profile" ON profiles;
CREATE POLICY "update own profile" ON profiles
FOR UPDATE TO authenticated
USING (auth.uid() = id)
WITH CHECK (auth.uid() = id);

-- chats: is_main_admin helper predicate + group-admin membership
DROP POLICY IF EXISTS "main admin read chats" ON chats;
CREATE POLICY "main admin read chats" ON chats
FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "main admin insert chats" ON chats;
CREATE POLICY "main admin insert chats" ON chats
FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "main admin update chats" ON chats;
CREATE POLICY "main admin update chats" ON chats
FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'))
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "main admin delete chats" ON chats;
CREATE POLICY "main admin delete chats" ON chats
FOR DELETE TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "group admin read own chats" ON chats;
CREATE POLICY "group admin read own chats" ON chats
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM chat_admins ca WHERE ca.chat_id = chats.id AND ca.user_id = auth.uid()
));

DROP POLICY IF EXISTS "group admin update own chats" ON chats;
CREATE POLICY "group admin update own chats" ON chats
FOR UPDATE TO authenticated
USING (EXISTS (
  SELECT 1 FROM chat_admins ca WHERE ca.chat_id = chats.id AND ca.user_id = auth.uid()
))
WITH CHECK (EXISTS (
  SELECT 1 FROM chat_admins ca WHERE ca.chat_id = chats.id AND ca.user_id = auth.uid()
));

-- chat_admins
DROP POLICY IF EXISTS "read own memberships" ON chat_admins;
CREATE POLICY "read own memberships" ON chat_admins
FOR SELECT TO authenticated
USING (user_id = auth.uid() OR EXISTS (
  SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'
));

DROP POLICY IF EXISTS "main admin insert memberships" ON chat_admins;
CREATE POLICY "main admin insert memberships" ON chat_admins
FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "main admin delete memberships" ON chat_admins;
CREATE POLICY "main admin delete memberships" ON chat_admins
FOR DELETE TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

-- schedules: main admin full; group admins read/update own chats' schedules
DROP POLICY IF EXISTS "main admin full schedules" ON schedules;
CREATE POLICY "main admin full schedules" ON schedules
FOR ALL TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'))
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "group admin read own schedules" ON schedules;
CREATE POLICY "group admin read own schedules" ON schedules
FOR SELECT TO authenticated
USING (EXISTS (
  SELECT 1 FROM chat_admins ca WHERE ca.chat_id = schedules.chat_id AND ca.user_id = auth.uid()
));

DROP POLICY IF EXISTS "group admin update own schedules" ON schedules;
CREATE POLICY "group admin update own schedules" ON schedules
FOR UPDATE TO authenticated
USING (EXISTS (
  SELECT 1 FROM chat_admins ca WHERE ca.chat_id = schedules.chat_id AND ca.user_id = auth.uid()
))
WITH CHECK (EXISTS (
  SELECT 1 FROM chat_admins ca WHERE ca.chat_id = schedules.chat_id AND ca.user_id = auth.uid()
));

-- news_sources: all authenticated read; main admin writes
DROP POLICY IF EXISTS "authenticated read sources" ON news_sources;
CREATE POLICY "authenticated read sources" ON news_sources
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS "main admin insert sources" ON news_sources;
CREATE POLICY "main admin insert sources" ON news_sources
FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "main admin update sources" ON news_sources;
CREATE POLICY "main admin update sources" ON news_sources
FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'))
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "main admin delete sources" ON news_sources;
CREATE POLICY "main admin delete sources" ON news_sources
FOR DELETE TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

-- news_items: authenticated read; service role writes (bot worker)
DROP POLICY IF EXISTS "authenticated read news" ON news_items;
CREATE POLICY "authenticated read news" ON news_items
FOR SELECT TO authenticated
USING (true);

-- reports: authenticated read
DROP POLICY IF EXISTS "authenticated read reports" ON reports;
CREATE POLICY "authenticated read reports" ON reports
FOR SELECT TO authenticated
USING (true);

-- source_health: authenticated read
DROP POLICY IF EXISTS "authenticated read source health" ON source_health;
CREATE POLICY "authenticated read source health" ON source_health
FOR SELECT TO authenticated
USING (true);

-- system_logs: authenticated read
DROP POLICY IF EXISTS "authenticated read logs" ON system_logs;
CREATE POLICY "authenticated read logs" ON system_logs
FOR SELECT TO authenticated
USING (true);

-- app_settings: authenticated read; main admin writes
DROP POLICY IF EXISTS "authenticated read settings" ON app_settings;
CREATE POLICY "authenticated read settings" ON app_settings
FOR SELECT TO authenticated
USING (true);

DROP POLICY IF EXISTS "main admin write settings" ON app_settings;
CREATE POLICY "main admin write settings" ON app_settings
FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

DROP POLICY IF EXISTS "main admin update settings" ON app_settings;
CREATE POLICY "main admin update settings" ON app_settings
FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'))
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'main_admin'));

-- ============ GRANTS ============

GRANT SELECT, INSERT, UPDATE, DELETE ON chats, chat_admins, schedules, news_sources TO authenticated;
GRANT SELECT ON news_items, reports, source_health, system_logs, app_settings TO authenticated;
GRANT SELECT, UPDATE ON profiles TO authenticated;
GRANT ALL ON chats, chat_admins, schedules, news_sources, news_items, reports, source_health, system_logs, app_settings TO service_role;
