-- GMIB security follow-up: remove anonymous table grants and keep the
-- SECURITY DEFINER profile helper outside the exposed public API schema.
BEGIN;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM anon, PUBLIC;
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
CREATE OR REPLACE FUNCTION private.is_main_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
  SELECT EXISTS (SELECT 1 FROM public.profiles AS p WHERE p.id = auth.uid() AND p.role = 'main_admin');
$function$;
REVOKE ALL ON FUNCTION private.is_main_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_main_admin() TO authenticated;
DROP POLICY IF EXISTS "read own or all profiles" ON public.profiles;
CREATE POLICY "read own or all profiles" ON public.profiles FOR SELECT TO authenticated
USING (auth.uid() = id OR private.is_main_admin());
DROP FUNCTION IF EXISTS public.is_main_admin();
COMMIT;
