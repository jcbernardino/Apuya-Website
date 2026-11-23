-- APUYA DSS - Reversible staff account suspension
-- Run once in Supabase Dashboard > SQL Editor.

alter table public.profiles
  add column if not exists is_suspended boolean not null default false;

-- Block existing access tokens immediately through the database policies.
create or replace function public.is_staff()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and not is_suspended);
$$;

create or replace function public.is_owner()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'owner' and not is_suspended);
$$;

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
    false
  );
$$;
