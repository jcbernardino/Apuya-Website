-- Verified branch coordinates used by the Strategic Analytics K-Means map.
-- No locations are seeded: owners must enter and verify actual branch coordinates.

begin;

create table if not exists public.dss_branch_locations (
  branch_name text primary key check (length(btrim(branch_name)) between 1 and 120),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  verified_address text not null check (length(btrim(verified_address)) between 5 and 500),
  verification_source text not null check (verification_source ~* '^https?://.+'),
  verified_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid not null default auth.uid() references auth.users(id)
);

create or replace function public.touch_dss_branch_location()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  new.updated_by = coalesce(auth.uid(), new.updated_by);
  return new;
end;
$$;

drop trigger if exists trg_touch_dss_branch_location on public.dss_branch_locations;
create trigger trg_touch_dss_branch_location
  before update on public.dss_branch_locations
  for each row execute function public.touch_dss_branch_location();

alter table public.dss_branch_locations enable row level security;
revoke all on table public.dss_branch_locations from public, anon, authenticated;
grant select, insert, update, delete on table public.dss_branch_locations to authenticated;

drop policy if exists "Permitted staff read verified branch coordinates" on public.dss_branch_locations;
create policy "Permitted staff read verified branch coordinates"
  on public.dss_branch_locations for select to authenticated
  using (public.has_permission('kmeans_clustering'));

drop policy if exists "Owners manage verified branch coordinates" on public.dss_branch_locations;
create policy "Owners manage verified branch coordinates"
  on public.dss_branch_locations for all to authenticated
  using (public.is_owner()) with check (public.is_owner());

do $$
begin
  begin
    alter publication supabase_realtime add table public.dss_branch_locations;
  exception when duplicate_object then null;
  end;
end;
$$;

commit;
