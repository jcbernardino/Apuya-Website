-- Match the branch formats used by IMS and DSS without widening access to other branches.
begin;

create or replace function public.ims_sync_branch_key(p_name text)
returns text
language sql immutable
set search_path = ''
as $$
  select case normalized when 'DAET (MAIN)' then 'DAET' else nullif(normalized, '') end
  from (select upper(trim(regexp_replace(replace(p_name, '_', ' '), '[[:space:]]+', ' ', 'g'))) as normalized) n
$$;

revoke all on function public.ims_sync_branch_key(text) from public, anon;
grant execute on function public.ims_sync_branch_key(text) to authenticated, service_role;

alter policy ims_live_records_read on public.ims_live_records
using (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or public.ims_sync_branch_key(branch) = (
      select public.ims_sync_branch_key(p.branch) from public.profiles p where p.id = auth.uid()
    )
  )
);

alter policy "ims sync runs read" on public.ims_sync_runs
using (
  public.has_permission('ims_sync')
  and (
    public.is_owner()
    or (source_type = 'API' and public.ims_sync_branch_key(scope_branch) = (
      select public.ims_sync_branch_key(p.branch) from public.profiles p where p.id = auth.uid()
    ))
    or scope_branch = (select p.branch from public.profiles p where p.id = auth.uid())
  )
);

commit;
