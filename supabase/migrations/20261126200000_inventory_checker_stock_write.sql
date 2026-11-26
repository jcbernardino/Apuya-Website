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

-- Remove legacy permissive policies before granting checker-only stock entry.
drop policy if exists "staff full access" on public.inventory_records;
drop policy if exists "inventory write" on public.inventory_records;
drop policy if exists "inventory checker writes" on public.inventory_records;

create policy "inventory checker writes" on public.inventory_records
  for all to authenticated
  using (public.is_inventory_checker())
  with check (public.is_inventory_checker());

commit;