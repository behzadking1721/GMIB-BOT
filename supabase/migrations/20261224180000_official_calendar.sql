-- GMIB slice 6.1: official free economic calendar.
-- Adds non-sensitive dashboard status detail only. Events themselves are
-- cached in economic_calendar_cache (service-role) and alert delivery/dedupe
-- continues to use news_deliveries from slice 6. No forecast data is stored
-- by the official provider. Authenticated users may read status/next events;
-- only service_role writes.
-- Activation: apply this migration, set optional free keys, deploy
-- worker-tick, then merge/deploy dashboard.

BEGIN;

ALTER TABLE public.calendar_provider_status
  ADD COLUMN IF NOT EXISTS next_events jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS source_status jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS notices jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.calendar_provider_status
  DROP CONSTRAINT IF EXISTS calendar_provider_status_next_events_array,
  DROP CONSTRAINT IF EXISTS calendar_provider_status_source_status_array,
  DROP CONSTRAINT IF EXISTS calendar_provider_status_notices_array;
ALTER TABLE public.calendar_provider_status
  ADD CONSTRAINT calendar_provider_status_next_events_array
    CHECK (jsonb_typeof(next_events) = 'array'),
  ADD CONSTRAINT calendar_provider_status_source_status_array
    CHECK (jsonb_typeof(source_status) = 'array'),
  ADD CONSTRAINT calendar_provider_status_notices_array
    CHECK (jsonb_typeof(notices) = 'array');

UPDATE public.calendar_provider_status
SET provider = 'official',
    active = true,
    supports_actual = true,
    reason = 'Official free calendar active: Federal Reserve, BLS, BEA, ECB, Census and EIA. GMIB impact; no consensus forecast. BEA/EIA results need free API keys; Census/PPI results are warning-only until verified.',
    notices = '[
      "Official agency/central-bank calendar; GMIB assigns impact. No consensus forecast is shown.",
      "BLS result values come from the BLS Public Data API, which BLS states lags publication by one day; result alerts therefore wait for the API value.",
      "This product uses the Bureau of Economic Analysis (BEA) Data API but is not endorsed or certified by BEA.",
      "This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.",
      "Sources: Federal Reserve, BLS, BEA, ECB, Census Bureau and EIA. ECB information is reproduced with citation; translations/classifications are GMIB''s."
    ]'::jsonb,
    updated_at = now()
WHERE id = true;

COMMIT;
