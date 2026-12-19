/*
  GMIB security hardening migration
  - Enable RLS on profiles.
  - Prevent dashboard users from changing their own role.
  - Make first-admin bootstrap concurrency-safe.
  - Harden SECURITY DEFINER search_path settings.
*/

BEGIN;

-- SECURITY DEFINER helper avoids recursive profiles RLS checks.
CREATE OR REPLACE FUNCTION public.is_main_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = auth.uid()
      AND p.role = 'main_admin'
  );
$function$;

REVOKE ALL ON FUNCTION public.is_main_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_main_admin() TO authenticated, service_role;

-- Tighten the signup trigger function's search path.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  INSERT INTO public.profiles (id, email, role)
  VALUES (NEW.id, NEW.email, 'group_admin')
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$function$;

-- Serialize first-admin promotion so simultaneous signups cannot both win.
CREATE OR REPLACE FUNCTION public.promote_first_admin()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('gmib:main-admin-bootstrap', 0)
  );

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE role = 'main_admin'
  ) THEN
    UPDATE public.profiles
    SET role = 'main_admin'
    WHERE id = NEW.id;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promote_first_admin() FROM PUBLIC, anon, authenticated;

-- Enable row-level security; users may only read their own profile unless
-- they are the main administrator.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read own or all profiles" ON public.profiles;
CREATE POLICY "read own or all profiles"
ON public.profiles
FOR SELECT
TO authenticated
USING (auth.uid() = id OR public.is_main_admin());

-- Profiles are created by the trusted auth trigger, not by browser clients.
DROP POLICY IF EXISTS "insert own profile" ON public.profiles;
DROP POLICY IF EXISTS "update own profile" ON public.profiles;

CREATE POLICY "update own profile"
ON public.profiles
FOR UPDATE
TO authenticated
USING (auth.uid() = id)
WITH CHECK (auth.uid() = id);

-- Remove broad table-level write access. The dashboard can only edit the
-- non-sensitive display_name column; role and email remain server-managed.
REVOKE ALL PRIVILEGES ON TABLE public.profiles FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.profiles FROM authenticated;
GRANT SELECT ON TABLE public.profiles TO authenticated;
GRANT UPDATE (display_name) ON TABLE public.profiles TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.profiles TO service_role;

COMMIT;
