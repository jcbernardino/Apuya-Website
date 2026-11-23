-- Read-only DSS mirror for live records from the separate iMobileApuya project.
-- No operational DSS inventory, users, roles, or product catalogue is changed.
begin;

create table if not exists public.ims_live_records (
  source_table text not null check (source_table in ('inventory_entries', 'tank_transactions', 'daily_reports')),
  source_record_id uuid not null,
  last_event_id uuid not null,
  source_event_at timestamptz not null,
  branch text not null,
  record_data jsonb not null default '{}'::jsonb,
  is_deleted boolean not null default false,
  received_at timestamptz not null default now(),
  primary key (source_table, source_record_id)
);

create index if not exists ims_live_records_branch_event_idx
  on public.ims_live_records (lower(branch), source_event_at desc)
  where not is_deleted;

alter table public.ims_live_records enable row level security;
drop policy if exists ims_live_records_read on public.ims_live_records;
create policy ims_live_records_read
  on public.ims_live_records for select to authenticated
  using (
    public.has_permission('ims_sync')
    and (
      public.is_owner()
      or lower(branch) = lower((select p.branch from public.profiles p where p.id = auth.uid()))
    )
  );

revoke all on public.ims_live_records from anon, authenticated;
grant select on public.ims_live_records to authenticated;
grant all on public.ims_live_records to service_role;

create or replace function public.apply_ims_live_event(
  p_source_table text,
  p_source_record_id uuid,
  p_event_id uuid,
  p_source_event_at timestamptz,
  p_branch text,
  p_record_data jsonb,
  p_is_deleted boolean
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_source_table not in ('inventory_entries', 'tank_transactions', 'daily_reports') then
    raise exception 'Unsupported iMobileApuya source table';
  end if;
  if nullif(trim(p_branch), '') is null then
    raise exception 'A branch is required for mirrored records';
  end if;

  insert into public.ims_live_records as current_row
    (source_table, source_record_id, last_event_id, source_event_at, branch, record_data, is_deleted, received_at)
  values
    (p_source_table, p_source_record_id, p_event_id, p_source_event_at, trim(p_branch), coalesce(p_record_data, '{}'::jsonb), p_is_deleted, now())
  on conflict (source_table, source_record_id) do update
    set last_event_id = excluded.last_event_id,
        source_event_at = excluded.source_event_at,
        branch = excluded.branch,
        record_data = excluded.record_data,
        is_deleted = excluded.is_deleted,
        received_at = now()
    where excluded.source_event_at >= current_row.source_event_at;
end;
$$;

revoke all on function public.apply_ims_live_event(text, uuid, uuid, timestamptz, text, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.apply_ims_live_event(text, uuid, uuid, timestamptz, text, jsonb, boolean) to service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'ims_live_records'
     ) then
    execute 'alter publication supabase_realtime add table public.ims_live_records';
  end if;
end;
$$;

commit;
