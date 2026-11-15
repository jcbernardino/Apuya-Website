-- ============================================================
-- APUYA DSS — IMS Integration & Validation module
-- Run AFTER the existing Supabase schema and access-security setup.
-- Adds only new tables; does not alter existing operational tables.
-- ============================================================

create table if not exists public.ims_sync_runs (
  id                  uuid primary key default gen_random_uuid(),
  sync_code           text not null unique,
  source_name         text not null,
  source_type         text not null default 'CSV',
  started_at          timestamptz not null default now(),
  completed_at        timestamptz,
  records_received    integer not null default 0 check (records_received >= 0),
  records_matched     integer not null default 0 check (records_matched >= 0),
  records_mismatched  integer not null default 0 check (records_mismatched >= 0),
  records_pending     integer not null default 0 check (records_pending >= 0),
  status              text not null default 'success'
                      check (status in ('success', 'warning', 'failed')),
  message             text,
  scope_branch        text,
  created_by          uuid references auth.users(id) on delete set null,
  created_at          timestamptz not null default now()
);

create table if not exists public.ims_transaction_records (
  id                      uuid primary key default gen_random_uuid(),
  sync_run_id             uuid not null references public.ims_sync_runs(id) on delete cascade,
  external_transaction_id text not null,
  branch                  text not null,
  transaction_date        date not null,
  product_type            text not null,
  cylinder_size           text,
  quantity                integer not null check (quantity >= 0),
  total_amount            numeric(12,2),
  dss_transaction_id      text,
  validation_status       text not null default 'pending'
                          check (validation_status in ('matched', 'mismatched', 'pending', 'reviewed')),
  validation_note         text,
  validated_by            text,
  validated_at            timestamptz,
  raw_record              jsonb not null default '{}'::jsonb,
  created_at              timestamptz not null default now(),
  unique (sync_run_id, external_transaction_id, branch)
);

create index if not exists idx_ims_sync_runs_started
  on public.ims_sync_runs (started_at desc);

create index if not exists idx_ims_sync_runs_scope_branch
  on public.ims_sync_runs (scope_branch);

create index if not exists idx_ims_transactions_date
  on public.ims_transaction_records (transaction_date desc);

create index if not exists idx_ims_transactions_branch
  on public.ims_transaction_records (branch);

create index if not exists idx_ims_transactions_status
  on public.ims_transaction_records (validation_status);

alter table public.ims_sync_runs enable row level security;
alter table public.ims_transaction_records enable row level security;

-- Remove only policies owned by this module migration so it can be safely rerun.
drop policy if exists "ims sync runs read" on public.ims_sync_runs;
drop policy if exists "ims sync runs insert" on public.ims_sync_runs;
drop policy if exists "ims sync runs update" on public.ims_sync_runs;
drop policy if exists "ims transactions read" on public.ims_transaction_records;
drop policy if exists "ims transactions insert" on public.ims_transaction_records;
drop policy if exists "ims transactions update" on public.ims_transaction_records;

-- Business Owners can review all branches. Other authorized users are limited
-- to the branch assigned to their profile.
create policy "ims sync runs read"
on public.ims_sync_runs
for select to authenticated
using (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or scope_branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
);

create policy "ims sync runs insert"
on public.ims_sync_runs
for insert to authenticated
with check (
  public.has_permission('ims_sync')
  and created_by = auth.uid()
  and (
    public.is_owner()
    or scope_branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
);

create policy "ims sync runs update"
on public.ims_sync_runs
for update to authenticated
using (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or scope_branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
)
with check (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or scope_branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
);

create policy "ims transactions read"
on public.ims_transaction_records
for select to authenticated
using (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
);

create policy "ims transactions insert"
on public.ims_transaction_records
for insert to authenticated
with check (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
);

create policy "ims transactions update"
on public.ims_transaction_records
for update to authenticated
using (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
)
with check (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
);

revoke all on public.ims_sync_runs, public.ims_transaction_records from anon;
grant select, insert, update on public.ims_sync_runs to authenticated;
grant select, insert, update on public.ims_transaction_records to authenticated;

-- ============================================================
-- End of IMS module migration.
-- Existing tables and records are not modified.
-- ============================================================
