-- Reapply the intended role_permissions RLS rules on an existing Supabase project.
-- Only the Business Owner can change BM/IC permissions. Staff can read them.
-- The owner's own permissions and User Management stay locked.

begin;

alter table public.role_permissions enable row level security;

drop policy if exists "staff read permissions" on public.role_permissions;
create policy "staff read permissions" on public.role_permissions
  for select to authenticated
  using (public.is_staff());

drop policy if exists "owner edits permissions" on public.role_permissions;
create policy "owner edits permissions" on public.role_permissions
  for all to authenticated
  using (
    public.is_owner()
    and role <> 'owner'
    and feature <> 'user_management'
  )
  with check (
    public.is_owner()
    and role <> 'owner'
    and feature <> 'user_management'
  );

revoke all on public.role_permissions from anon;
grant select, insert, update, delete on public.role_permissions to authenticated;

commit;

-- If permission saves are still blocked, check that the owner profile has role='owner'.
-- Replace OWNER_EMAIL with the Business Owner's login email and run separately:
-- select p.full_name, u.email, p.role
-- from public.profiles p
-- join auth.users u on u.id = p.id
-- where lower(u.email) = lower('OWNER_EMAIL');
-- To inspect the active policies on this table, run separately:
-- select policyname, permissive, roles, cmd, qual, with_check
-- from pg_policies
-- where schemaname = 'public' and tablename = 'role_permissions';
