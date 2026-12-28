-- Ordinary dashboard users may see health for GMIB default sources and their
-- own personal sources. Other users' personal-source health remains private;
-- the main admin keeps the full operational view.
BEGIN;

DROP POLICY IF EXISTS "read own source health" ON public.source_health;
DROP POLICY IF EXISTS "read visible source health" ON public.source_health;
CREATE POLICY "read visible source health" ON public.source_health
FOR SELECT TO authenticated
USING (
  private.is_main_admin()
  OR EXISTS (
    SELECT 1
    FROM public.news_sources AS s
    WHERE s.id = source_health.source_id
      AND (s.owner_id IS NULL OR s.owner_id = auth.uid())
  )
);

COMMIT;
