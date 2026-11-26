-- =====================================================================
-- APUYA: DSS  -  Access control (RBAC) + audit trail
-- Safe to run more than once.
--   * New project:      already included at the end of schema.sql, nothing more to do
--   * Existing project: run THIS file once in Supabase > SQL Editor
-- =====================================================================

-- ---------- 1. Roles: owner, branch_manager, inventory_checker ----------
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'branch_manager' where role = 'admin';
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('owner', 'branch_manager', 'inventory_checker'));

alter table public.profiles add column if not exists email  text;
alter table public.profiles add column if not exists branch text;

-- Fill in missing emails for accounts created earlier.
update public.profiles p set email = u.email
from auth.users u
where u.id = p.id and p.email is null;

-- ---------- 2. Which role may use which feature ----------
create table if not exists public.role_permissions (
  role        text not null check (role in ('owner', 'branch_manager', 'inventory_checker')),
  feature     text not null check (feature in (
                'kpi_dashboard', 'demand_forecast', 'kmeans_clustering', 'decision_recs',
                'tank_tracking', 'trip_accountability', 'ims_sync', 'user_management', 'reports')),
  allowed     boolean not null default false,
  updated_at  timestamptz not null default now(),
  primary key (role, feature)
);

insert into public.role_permissions (role, feature, allowed)
select r.role, f.feature,
  case
    when r.role = 'owner' then true
    when r.role = 'branch_manager' then f.feature <> 'user_management'
    else f.feature in ('tank_tracking', 'trip_accountability', 'ims_sync')
  end
from (values ('owner'), ('branch_manager'), ('inventory_checker')) as r(role)
cross join (values ('kpi_dashboard'), ('demand_forecast'), ('kmeans_clustering'), ('decision_recs'),
                   ('tank_tracking'), ('trip_accountability'), ('ims_sync'), ('user_management'), ('reports')) as f(feature)
on conflict (role, feature) do nothing;

-- Branch Managers oversee tank assets and trip records; only Inventory Checkers enter changes.
update public.role_permissions
set allowed = true, updated_at = now()
where role = 'branch_manager' and feature = 'tank_tracking';

-- ---------- 3. Helper functions used by the security rules ----------
create or replace function public.is_owner()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner');
$$;

create or replace function public.is_inventory_checker()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select public.is_staff()
    and exists (
      select 1
      from public.profiles p
      where p.id = auth.uid()
        and p.role = 'inventory_checker'
    );
$$;

revoke all on function public.is_inventory_checker() from public, anon;
grant execute on function public.is_inventory_checker() to authenticated;
-- Owners can do everything. Everyone else needs the feature switched on for their role.
create or replace function public.has_permission(f text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select p.role = 'owner'
            or exists (select 1 from public.role_permissions rp
                       where rp.role = p.role and rp.feature = f and rp.allowed)
     from public.profiles p
     where p.id = auth.uid()),
    false);
$$;

-- ---------- 4. Audit trail (cannot be edited or deleted from the app) ----------
create table if not exists public.activity_log (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  user_id     uuid,
  user_name   text,
  action      text not null,
  result      text not null default 'ok' check (result in ('ok', 'approved', 'failed')),
  ip          text
);
create index if not exists activity_log_created_idx on public.activity_log (created_at desc);

-- The database (not the browser) records who did it and from which IP.
create or replace function public.stamp_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  hdrs json := nullif(current_setting('request.headers', true), '')::json;
begin
  new.user_id   := auth.uid();
  new.user_name := coalesce((select full_name from public.profiles where id = auth.uid()), 'System');
  new.created_at := now();
  new.ip := nullif(trim(split_part(coalesce(hdrs ->> 'x-forwarded-for', ''), ',', 1)), '');
  return new;
end;
$$;

drop trigger if exists trg_stamp_activity on public.activity_log;
create trigger trg_stamp_activity before insert on public.activity_log
  for each row execute function public.stamp_activity();

-- ---------- 5. Row Level Security ----------
alter table public.role_permissions enable row level security;
alter table public.activity_log     enable row level security;

-- profiles: you see your own row; the owner sees everyone and can change roles (not their own).
drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_owner());

drop policy if exists "owner updates profiles" on public.profiles;
create policy "owner updates profiles" on public.profiles
  for update to authenticated
  using (public.is_owner() and id <> auth.uid())
  with check (public.is_owner() and id <> auth.uid()
              and role in ('owner', 'branch_manager', 'inventory_checker'));

-- role_permissions: every staff member can read (the app needs it); only the owner can change,
-- and never the owner's own row or the User Management switch.
drop policy if exists "staff read permissions" on public.role_permissions;
create policy "staff read permissions" on public.role_permissions
  for select to authenticated using (public.is_staff());

drop policy if exists "owner edits permissions" on public.role_permissions;
create policy "owner edits permissions" on public.role_permissions
  for all to authenticated
  using (public.is_owner() and role <> 'owner' and feature <> 'user_management')
  with check (public.is_owner() and role <> 'owner' and feature <> 'user_management');

-- activity_log: any staff member can add entries; only people with User Management can read them.
drop policy if exists "staff write log" on public.activity_log;
create policy "staff write log" on public.activity_log
  for insert to authenticated with check (public.is_staff());

drop policy if exists "managers read log" on public.activity_log;
create policy "managers read log" on public.activity_log
  for select to authenticated using (public.has_permission('user_management'));

-- Business data now follows the permission switches.
drop policy if exists "staff full access" on public.inventory_records;
drop policy if exists "inventory read"  on public.inventory_records;
drop policy if exists "inventory write" on public.inventory_records;
drop policy if exists "inventory checker writes" on public.inventory_records;
create policy "inventory read" on public.inventory_records
  for select to authenticated using (public.is_staff());
create policy "inventory checker writes" on public.inventory_records
  for all to authenticated
  using (public.is_inventory_checker())
  with check (public.is_inventory_checker());

drop policy if exists "staff full access" on public.tanks;
drop policy if exists "tanks read"  on public.tanks;
drop policy if exists "tanks write" on public.tanks;
drop policy if exists "tanks checker writes" on public.tanks;
create policy "tanks read" on public.tanks
  for select to authenticated using (public.has_permission('tank_tracking') or public.has_permission('reports'));
create policy "tanks checker writes" on public.tanks
  for all to authenticated
  using (public.is_inventory_checker()) with check (public.is_inventory_checker());

drop policy if exists "staff full access" on public.trips;
drop policy if exists "trips read"  on public.trips;
drop policy if exists "trips write" on public.trips;
drop policy if exists "trips checker writes" on public.trips;
create policy "trips read" on public.trips
  for select to authenticated using (public.has_permission('trip_accountability') or public.has_permission('reports'));
create policy "trips checker writes" on public.trips
  for all to authenticated
  using (public.is_inventory_checker()) with check (public.is_inventory_checker());

-- ---------- 6. Privileges ----------
revoke all on public.role_permissions, public.activity_log from anon;
grant select on public.profiles to authenticated;
grant update (role, branch, full_name) on public.profiles to authenticated;
grant select, insert, update, delete on public.role_permissions to authenticated;
grant select, insert on public.activity_log to authenticated;

-- ---------- 7. Live updates ----------
do $$
begin
  begin alter publication supabase_realtime add table public.activity_log;     exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.role_permissions; exception when duplicate_object then null; end;
end $$;

