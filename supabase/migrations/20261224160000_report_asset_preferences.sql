-- GMIB slice 5: report design + reliable market data.
--
-- Extends chats.asset_preferences so admins can store crypto and forex
-- asset selections in addition to the existing gold/oil commodities
-- selection. No existing chat row is rewritten: missing keys keep the
-- worker defaults (BTC/ETH/SOL/XRP/BNB and EURUSD/GBPUSD/USDJPY/DXY).
--
-- Activation order: apply this migration before deploying worker-tick if
-- asset preferences will be written. The worker itself tolerates missing
-- keys, so existing chats keep working either way.
--
-- Rollback: redeploy the previous worker first. The wider CHECK can stay;
-- restoring the old constraint requires removing crypto/forex keys first.

BEGIN;

ALTER TABLE public.chats
  DROP CONSTRAINT IF EXISTS chats_asset_preferences_valid;

ALTER TABLE public.chats
  ADD CONSTRAINT chats_asset_preferences_valid CHECK (
    jsonb_typeof(asset_preferences) = 'object'
    AND asset_preferences - 'commodities' - 'crypto' - 'forex' = '{}'::jsonb
    AND (
      NOT (asset_preferences ? 'commodities')
      OR (
        jsonb_typeof(asset_preferences -> 'commodities') = 'array'
        AND (asset_preferences -> 'commodities') <@ '["gold","oil"]'::jsonb
      )
    )
    AND (
      NOT (asset_preferences ? 'crypto')
      OR (
        jsonb_typeof(asset_preferences -> 'crypto') = 'array'
        AND jsonb_array_length(asset_preferences -> 'crypto') BETWEEN 1 AND 8
        AND (asset_preferences -> 'crypto') <@
          '["BTC","ETH","SOL","XRP","BNB","DOGE","ADA","LINK","AVAX","DOT"]'::jsonb
      )
    )
    AND (
      NOT (asset_preferences ? 'forex')
      OR (
        jsonb_typeof(asset_preferences -> 'forex') = 'array'
        AND jsonb_array_length(asset_preferences -> 'forex') BETWEEN 1 AND 8
        AND (asset_preferences -> 'forex') <@
          '["EURUSD","GBPUSD","USDJPY","DXY","USDCHF","AUDUSD","USDCAD","NZDUSD"]'::jsonb
      )
    )
  );

COMMIT;
