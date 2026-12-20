-- GMIB scheduler execution ledger.
-- Local migration draft only: do not apply to production until the worker integration is tested.

create table if not exists public.gmib_schedule_runs (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.schedules(id) on delete cascade,
  scheduled_for timestamptz not null,
  status text not null default 'running'
    check (status in ('running', 'succeeded', 'failed')),
  attempt_count integer not null default 1 check (attempt_count between 1 and 5),
  claimed_at timestamptz not null default now(),
  finished_at timestamptz,
  last_error text,
  telegram_message_id bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint gmib_schedule_runs_schedule_slot_key unique (schedule_id, scheduled_for)
);

create index if not exists gmib_schedule_runs_status_claimed_idx
  on public.gmib_schedule_runs (status, claimed_at);

alter table public.gmib_schedule_runs enable row level security;

revoke all on table public.gmib_schedule_runs from anon, authenticated;
grant select, insert, update, delete on table public.gmib_schedule_runs to service_role;

create or replace function public.claim_gmib_schedule_run(
  p_schedule_id uuid,
  p_scheduled_for timestamptz,
  p_lease_seconds integer default 300
)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  claimed_id uuid;
  lease_interval interval;
begin
  if p_schedule_id is null or p_scheduled_for is null then
    raise exception 'schedule_id and scheduled_for are required';
  end if;

  lease_interval := make_interval(
    secs => greatest(30, least(coalesce(p_lease_seconds, 300), 3600))
  );

  insert into public.gmib_schedule_runs as existing (
    schedule_id, scheduled_for, status, attempt_count, claimed_at, updated_at
  )
  values (
    p_schedule_id, p_scheduled_for, 'running', 1, now(), now()
  )
  on conflict (schedule_id, scheduled_for) do update
    set status = 'running',
        attempt_count = existing.attempt_count + 1,
        claimed_at = now(),
        finished_at = null,
        last_error = null,
        updated_at = now()
    where existing.attempt_count < 5
      and (
        existing.status = 'failed'
        or (
          existing.status = 'running'
          and existing.claimed_at < now() - lease_interval
        )
      )
  returning id into claimed_id;

  return claimed_id;
end;
$$;

revoke all on function public.claim_gmib_schedule_run(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.claim_gmib_schedule_run(uuid, timestamptz, integer) to service_role;

-- A global lease prevents overlapping scheduled ticks from interleaving
-- different report types for the same Telegram destination.
create table if not exists public.gmib_worker_tick_lock (
  lock_key text primary key default 'global' check (lock_key = 'global'),
  owner_token uuid not null,
  claimed_at timestamptz not null default now(),
  expires_at timestamptz not null
);

alter table public.gmib_worker_tick_lock enable row level security;
revoke all on table public.gmib_worker_tick_lock from anon, authenticated;
grant select, insert, update, delete on table public.gmib_worker_tick_lock to service_role;

create or replace function public.claim_gmib_worker_tick(
  p_owner_token uuid,
  p_lease_seconds integer default 300
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  claimed boolean := false;
  lease_interval interval;
begin
  if p_owner_token is null then
    raise exception 'owner_token is required';
  end if;

  lease_interval := make_interval(
    secs => greatest(60, least(coalesce(p_lease_seconds, 300), 900))
  );

  insert into public.gmib_worker_tick_lock as existing (
    lock_key, owner_token, claimed_at, expires_at
  )
  values ('global', p_owner_token, now(), now() + lease_interval)
  on conflict (lock_key) do update
    set owner_token = excluded.owner_token,
        claimed_at = now(),
        expires_at = excluded.expires_at
    where existing.expires_at < now()
  returning true into claimed;

  return coalesce(claimed, false);
end;
$$;

create or replace function public.release_gmib_worker_tick(
  p_owner_token uuid
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  released boolean := false;
begin
  if p_owner_token is null then
    return false;
  end if;

  update public.gmib_worker_tick_lock
  set expires_at = now()
  where lock_key = 'global'
    and owner_token = p_owner_token
  returning true into released;

  return coalesce(released, false);
end;
$$;

revoke all on function public.claim_gmib_worker_tick(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_gmib_worker_tick(uuid, integer) to service_role;
revoke all on function public.release_gmib_worker_tick(uuid) from public, anon, authenticated;
grant execute on function public.release_gmib_worker_tick(uuid) to service_role;
