-- =====================================================================
-- APUYA: DSS  -  Supabase schema
-- Run this whole file once in:  Supabase Dashboard > SQL Editor > New query
-- =====================================================================

-- ---------- 1. Staff profiles (who is allowed into the system) ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null,
  role        text not null default 'owner'
              check (role in ('owner', 'branch_manager', 'inventory_checker')),
  created_at  timestamptz not null default now()
);
alter table public.profiles add column if not exists is_suspended boolean not null default false;

-- True only for signed-in users that have a row in "profiles".
-- (Stops random sign-ups from reading or changing business data.)
create or replace function public.is_staff()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and not is_suspended);
$$;

-- ---------- 2. Inventory per product and branch ----------
create table if not exists public.inventory_records (
  id           uuid primary key default gen_random_uuid(),
  product      text not null check (product in (
    'T-PHNX', 'PREMIUM', 'T-GASUL', 'TOWN GRIPO', 'T-SOLANE', 'PHNX GRIPO', 'PHNX SALPAK', 'FIESTA',
    '5kg', '11kg', 'TOWNPO', '50kg', 'MEDIUM', '2.7 KG', 'DEFECTIVE', 'PHNXPO',
    'PHNXPAK', 'PHNX 50', 'ISLAND', 'ISLAND GAS', 'REGASCO', 'SEAGAS', 'PRYCEGAS', 'ECOSAVERS',
    'PETRON', 'SOLANE', 'MABUHAY GAS', 'BRENT/SUPERKALAN', '22kg'
  )),
  branch       text not null,
  beginning    integer not null check (beginning >= 0),
  additional   integer not null default 0 check (additional >= 0),
  remaining    integer not null check (remaining >= 0),
  batch_number text,
  physical_count integer check (physical_count is null or physical_count >= 0),
  safety_level integer not null check (safety_level > 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.inventory_records add column if not exists batch_number text;
alter table public.inventory_records add column if not exists physical_count integer
  check (physical_count is null or physical_count >= 0);
drop index if exists public.inventory_product_branch_uq;
create unique index if not exists inventory_product_branch_batch_uq
  on public.inventory_records (product, lower(branch), lower(batch_number))
  where batch_number is not null;
create unique index if not exists inventory_product_branch_legacy_uq
  on public.inventory_records (product, lower(branch))
  where batch_number is null;

-- ---------- 3. Tank assets ----------
create table if not exists public.tanks (
  id          text primary key,                       -- e.g. TK-0042
  size        text not null check (size in ('5kg', '11kg', '22kg', '50kg')),
  status      text not null check (status in ('full', 'empty', 'defective')),
  location    text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- 4. Delivery trips (used by the Trip table AND the map) ----------
create sequence if not exists public.trip_no_seq start 201;

create table if not exists public.trips (
  id            text primary key default ('#TRP-' || nextval('public.trip_no_seq')),
  driver        text not null,
  vehicle_type  text not null check (vehicle_type in ('Truck', 'Hauler', 'L300')),
  make          text not null,                        -- brand / model, e.g. Isuzu
  plate         text not null,
  from_place    text not null,
  to_place      text not null,
  full_goods    integer not null default 0 check (full_goods >= 0),
  empties       integer check (empties >= 0),         -- empties returned (null = not recorded yet)
  time_in       text,
  time_out      text,
  status        text not null default 'pending'
                check (status in ('pending', 'enroute', 'closed')),
  progress      integer not null default 0 check (progress between 0 and 100),
  approved      boolean not null default false,       -- owner approval -> empty pickup shows on map
  approved_at   timestamptz,
  route         jsonb,                                -- [[lat,lng], ...] road route drawn on the map
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (from_place <> to_place)
);

-- ---------- 5. Keep updated_at fresh ----------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_touch_inventory on public.inventory_records;
create trigger trg_touch_inventory before insert or update on public.inventory_records
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_touch_tanks on public.tanks;
create trigger trg_touch_tanks before insert or update on public.tanks
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_touch_trips on public.trips;
create trigger trg_touch_trips before insert or update on public.trips
  for each row execute function public.touch_updated_at();

-- Stamp the moment a trip is approved (and clear it if approval is undone).
create or replace function public.stamp_trip_approval()
returns trigger
language plpgsql
as $$
begin
  if new.approved then
    if tg_op = 'INSERT' or not old.approved then
      new.approved_at = now();
    else
      new.approved_at = old.approved_at;
    end if;
  else
    new.approved_at = null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_stamp_trip_approval on public.trips;
create trigger trg_stamp_trip_approval before insert or update on public.trips
  for each row execute function public.stamp_trip_approval();

-- ---------- 6. Row Level Security ----------
alter table public.profiles          enable row level security;
alter table public.inventory_records enable row level security;
alter table public.tanks             enable row level security;
alter table public.trips             enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists "staff full access" on public.inventory_records;
create policy "staff full access" on public.inventory_records
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "staff full access" on public.tanks;
create policy "staff full access" on public.tanks
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

drop policy if exists "staff full access" on public.trips;
create policy "staff full access" on public.trips
  for all to authenticated using (public.is_staff()) with check (public.is_staff());

-- ---------- 7. Privileges (signed-out visitors get nothing) ----------
revoke all on public.profiles, public.inventory_records, public.tanks, public.trips from anon;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.inventory_records, public.tanks, public.trips to authenticated;
grant usage, select on sequence public.trip_no_seq to authenticated;

-- ---------- 8. Live updates (map + tables refresh on every device) ----------
do $$
begin
  begin alter publication supabase_realtime add table public.trips;             exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.tanks;             exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.inventory_records; exception when duplicate_object then null; end;
end $$;

-- =====================================================================
-- 9. ACCESS CONTROL (RBAC) + AUDIT TRAIL  (same as access-security.sql)
-- =====================================================================

-- ---------- 1. Roles: owner, branch_manager, inventory_checker ----------
alter table public.profiles drop constraint if exists profiles_role_check;
update public.profiles set role = 'branch_manager' where role = 'admin';
alter table public.profiles
  add constraint profiles_role_check
  check (role in ('owner', 'branch_manager', 'inventory_checker'));

alter table public.profiles add column if not exists email  text;
alter table public.profiles add column if not exists branch text;
alter table public.profiles add column if not exists avatar_path text;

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
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner' and not is_suspended);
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
     where p.id = auth.uid() and not p.is_suspended),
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
