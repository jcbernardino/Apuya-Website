begin;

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

-- Branch Managers can view tank assets for oversight.
update public.role_permissions
set allowed = true, updated_at = now()
where role = 'branch_manager' and feature = 'tank_tracking';

-- Keep staff read access, while making all inventory/tank/trip writes checker-only.
drop policy if exists "staff full access" on public.inventory_records;
drop policy if exists "inventory write" on public.inventory_records;
drop policy if exists "inventory read" on public.inventory_records;
drop policy if exists "inventory checker writes" on public.inventory_records;
create policy "inventory read" on public.inventory_records
  for select to authenticated using (public.is_staff());
create policy "inventory checker writes" on public.inventory_records
  for all to authenticated
  using (public.is_inventory_checker()) with check (public.is_inventory_checker());

drop policy if exists "staff full access" on public.tanks;
drop policy if exists "tanks write" on public.tanks;
drop policy if exists "tanks read" on public.tanks;
drop policy if exists "tanks checker writes" on public.tanks;
create policy "tanks read" on public.tanks
  for select to authenticated using (public.has_permission('tank_tracking') or public.has_permission('reports'));
create policy "tanks checker writes" on public.tanks
  for all to authenticated
  using (public.is_inventory_checker()) with check (public.is_inventory_checker());

drop policy if exists "staff full access" on public.trips;
drop policy if exists "trips write" on public.trips;
drop policy if exists "trips read" on public.trips;
drop policy if exists "trips checker writes" on public.trips;
create policy "trips read" on public.trips
  for select to authenticated using (public.has_permission('trip_accountability') or public.has_permission('reports'));
create policy "trips checker writes" on public.trips
  for all to authenticated
  using (public.is_inventory_checker()) with check (public.is_inventory_checker());

commit;
