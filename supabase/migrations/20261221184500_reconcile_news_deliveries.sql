-- Reconcile the pre-existing news delivery queue with the versioned schema.
-- Safe intent: create only when absent; fail closed on incompatible existing objects.
-- This migration does not enqueue, delete, or rewrite delivery rows.
-- Apply to staging first. Do not use this file to authorize a production rollout.

DO $migration$
DECLARE
  v_table_oid oid;
  v_function_oid oid;
  v_column_count integer;
  v_column_mismatch_count integer;
  v_definition text;
  v_is_security_definer boolean;
  v_config text[];
BEGIN
  v_table_oid := pg_catalog.to_regclass('public.news_deliveries');

  IF v_table_oid IS NULL THEN
    IF pg_catalog.to_regclass('public.chats') IS NULL
       OR pg_catalog.to_regclass('public.news_items') IS NULL THEN
      RAISE EXCEPTION 'Cannot create public.news_deliveries: prerequisite tables public.chats and public.news_items must exist';
    END IF;

    EXECUTE $ddl$
      CREATE TABLE public.news_deliveries (
        id uuid NOT NULL DEFAULT gen_random_uuid(),
        news_item_id uuid NOT NULL,
        chat_id uuid NOT NULL,
        status text NOT NULL DEFAULT 'pending'::text,
        attempt_count smallint NOT NULL DEFAULT 0,
        next_attempt_at timestamptz,
        claimed_at timestamptz,
        claim_token uuid,
        finished_at timestamptz,
        last_error text,
        telegram_message_id bigint,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT news_deliveries_pkey PRIMARY KEY (id),
        CONSTRAINT news_deliveries_news_chat_key UNIQUE (news_item_id, chat_id),
        CONSTRAINT news_deliveries_attempt_count_check
          CHECK (attempt_count >= 0 AND attempt_count <= 5),
        CONSTRAINT news_deliveries_status_check
          CHECK (status = ANY (ARRAY['pending'::text, 'running'::text, 'succeeded'::text, 'failed'::text])),
        CONSTRAINT news_deliveries_chat_id_fkey
          FOREIGN KEY (chat_id) REFERENCES public.chats(id) ON DELETE RESTRICT,
        CONSTRAINT news_deliveries_news_item_id_fkey
          FOREIGN KEY (news_item_id) REFERENCES public.news_items(id) ON DELETE RESTRICT
      )
    $ddl$;
    v_table_oid := pg_catalog.to_regclass('public.news_deliveries');
  END IF;

  -- Verify the expected columns before adding or relying on any supporting objects.
  SELECT count(*) INTO v_column_count
  FROM pg_catalog.pg_attribute
  WHERE attrelid = v_table_oid
    AND attnum > 0
    AND NOT attisdropped
    AND attname = ANY (ARRAY[
      'id','news_item_id','chat_id','status','attempt_count','next_attempt_at',
      'claimed_at','claim_token','finished_at','last_error','telegram_message_id',
      'created_at','updated_at'
    ]);

  IF v_column_count <> 13 THEN
    RAISE EXCEPTION 'public.news_deliveries has an incompatible column set: expected 13 named columns, found %', v_column_count;
  END IF;

  -- Verify the key column types and nullability, not only their names.
  WITH expected(attname, type_name, must_be_not_null) AS (
    VALUES
      ('id','uuid',true),
      ('news_item_id','uuid',true),
      ('chat_id','uuid',true),
      ('status','text',true),
      ('attempt_count','smallint',true),
      ('next_attempt_at','timestamp with time zone',false),
      ('claimed_at','timestamp with time zone',false),
      ('claim_token','uuid',false),
      ('finished_at','timestamp with time zone',false),
      ('last_error','text',false),
      ('telegram_message_id','bigint',false),
      ('created_at','timestamp with time zone',true),
      ('updated_at','timestamp with time zone',true)
  )
  SELECT count(*) INTO v_column_mismatch_count
  FROM expected e
  LEFT JOIN pg_catalog.pg_attribute a
    ON a.attrelid = v_table_oid
   AND a.attname = e.attname
   AND a.attnum > 0
   AND NOT a.attisdropped
  WHERE a.attname IS NULL
     OR pg_catalog.format_type(a.atttypid, a.atttypmod) <> e.type_name
     OR a.attnotnull <> e.must_be_not_null;

  IF v_column_mismatch_count <> 0 THEN
    RAISE EXCEPTION 'public.news_deliveries has % column type/nullability mismatches', v_column_mismatch_count;
  END IF;


  CREATE INDEX IF NOT EXISTS news_deliveries_chat_idx
    ON public.news_deliveries USING btree (chat_id);
  CREATE INDEX IF NOT EXISTS news_deliveries_due_idx
    ON public.news_deliveries USING btree (next_attempt_at, created_at, id)
    WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));
  CREATE INDEX IF NOT EXISTS news_deliveries_lease_idx
    ON public.news_deliveries USING btree (claimed_at, id)
    WHERE (status = 'running'::text);

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_table_oid AND conname = 'news_deliveries_pkey' AND contype = 'p')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_table_oid AND conname = 'news_deliveries_news_chat_key' AND contype = 'u')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_table_oid AND conname = 'news_deliveries_attempt_count_check' AND contype = 'c')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_table_oid AND conname = 'news_deliveries_status_check' AND contype = 'c')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_table_oid AND conname = 'news_deliveries_chat_id_fkey' AND contype = 'f')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid = v_table_oid AND conname = 'news_deliveries_news_item_id_fkey' AND contype = 'f') THEN
    RAISE EXCEPTION 'public.news_deliveries is missing one or more expected named constraints; inspect manually before proceeding';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = v_table_oid AND c.relname = 'news_deliveries_chat_idx' AND i.indisvalid AND i.indisready)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = v_table_oid AND c.relname = 'news_deliveries_due_idx' AND i.indisvalid AND i.indisready)
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = v_table_oid AND c.relname = 'news_deliveries_lease_idx' AND i.indisvalid AND i.indisready) THEN
    RAISE EXCEPTION 'public.news_deliveries is missing one or more expected valid supporting indexes; inspect manually before proceeding';
  END IF;

  -- IF NOT EXISTS checks names only. Validate the actual indexed columns/predicates too.
  IF position('using btree (chat_id)' IN lower(pg_catalog.pg_get_indexdef(
       (SELECT indexrelid FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = v_table_oid AND c.relname = 'news_deliveries_chat_idx'))) = 0
     OR position('using btree (next_attempt_at, created_at, id)' IN lower(pg_catalog.pg_get_indexdef(
       (SELECT indexrelid FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = v_table_oid AND c.relname = 'news_deliveries_due_idx'))) = 0
     OR position('using btree (claimed_at, id)' IN lower(pg_catalog.pg_get_indexdef(
       (SELECT indexrelid FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid = i.indexrelid
        WHERE i.indrelid = v_table_oid AND c.relname = 'news_deliveries_lease_idx'))) = 0 THEN
    RAISE EXCEPTION 'One or more news_deliveries indexes have unexpected definitions; inspect manually';
  END IF;

  ALTER TABLE public.news_deliveries ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.news_deliveries OWNER TO postgres;

  -- Preserve the observed service_role access model; no client policies are added.
  REVOKE ALL PRIVILEGES ON TABLE public.news_deliveries FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN
    ON TABLE public.news_deliveries TO service_role;

  v_function_oid := pg_catalog.to_regprocedure('public.claim_news_deliveries(integer)');

  IF v_function_oid IS NULL THEN
    EXECUTE $function$
      CREATE FUNCTION public.claim_news_deliveries(p_limit integer DEFAULT 25)
      RETURNS SETOF public.news_deliveries
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path TO ''
      AS $body$
      BEGIN
        UPDATE public.news_deliveries
        SET
          status = 'failed',
          next_attempt_at = NULL,
          finished_at = pg_catalog.now(),
          last_error = COALESCE(last_error, 'claim lease expired after max attempts'),
          updated_at = pg_catalog.now()
        WHERE status = 'running'
          AND attempt_count >= 5
          AND claimed_at <= pg_catalog.now() - interval '5 minutes';

        RETURN QUERY
        WITH candidates AS MATERIALIZED (
          SELECT d.id
          FROM public.news_deliveries AS d
          WHERE d.attempt_count < 5
            AND (
              (d.status = 'pending' AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= pg_catalog.now()))
              OR (d.status = 'failed' AND d.next_attempt_at IS NOT NULL AND d.next_attempt_at <= pg_catalog.now())
              OR (d.status = 'running' AND d.claimed_at <= pg_catalog.now() - interval '5 minutes')
            )
          ORDER BY COALESCE(d.next_attempt_at, d.created_at), d.created_at, d.id
          FOR UPDATE SKIP LOCKED
          LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 25), 100))
        )
        UPDATE public.news_deliveries AS d
        SET
          status = 'running',
          attempt_count = d.attempt_count + 1,
          claimed_at = pg_catalog.now(),
          claim_token = pg_catalog.gen_random_uuid(),
          next_attempt_at = NULL,
          finished_at = NULL,
          last_error = CASE WHEN d.status = 'running' THEN 'previous claim lease expired' ELSE NULL END,
          updated_at = pg_catalog.now()
        FROM candidates AS c
        WHERE d.id = c.id
        RETURNING d.*;
      END;
      $body$;
    $function$;
    v_function_oid := pg_catalog.to_regprocedure('public.claim_news_deliveries(integer)');
  END IF;

  SELECT p.prosecdef, p.proconfig, pg_catalog.pg_get_functiondef(p.oid)
    INTO v_is_security_definer, v_config, v_definition
  FROM pg_catalog.pg_proc p
  WHERE p.oid = v_function_oid;

  IF NOT v_is_security_definer
     OR NOT ('search_path=""' = ANY (COALESCE(v_config, ARRAY[]::text[])))
     OR position('FOR UPDATE SKIP LOCKED' IN v_definition) = 0
     OR position('claim lease expired after max attempts' IN v_definition) = 0
     OR position('previous claim lease expired' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'public.claim_news_deliveries(integer) exists but does not match the expected SECURITY DEFINER, empty search_path, lease and retry behavior; inspect manually';
  END IF;

  ALTER FUNCTION public.claim_news_deliveries(integer) OWNER TO postgres;
  REVOKE ALL PRIVILEGES ON FUNCTION public.claim_news_deliveries(integer) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.claim_news_deliveries(integer) TO service_role;
END
$migration$;

