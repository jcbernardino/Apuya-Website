-- Run once in the Supabase SQL Editor after schema.sql and access-security.sql.
-- Private avatar storage. Signed URLs give the authenticated user short-lived access.

alter table public.profiles
  add column if not exists avatar_path text;

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'profile-photos',
  'profile-photos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- Replace the earlier policies that left the bucket publicly readable.
drop policy if exists "Public can view profile photos" on storage.objects;
drop policy if exists "Users upload their own profile photo" on storage.objects;
drop policy if exists "Users update their own profile photo" on storage.objects;

drop policy if exists "profile photos read own metadata" on storage.objects;
create policy "profile photos read own metadata"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "profile photos upload own" on storage.objects;
create policy "profile photos upload own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "profile photos replace own" on storage.objects;
create policy "profile photos replace own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  )
  with check (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

drop policy if exists "profile photos delete own" on storage.objects;
create policy "profile photos delete own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = (select auth.uid()::text)
  );

create or replace function public.set_my_avatar_path(p_avatar_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_path text := btrim(coalesce(p_avatar_path, ''));
begin
  if v_user_id is null then
    raise exception 'Authentication is required.';
  end if;

  if v_path = '' or length(v_path) > 160 then
    raise exception 'The profile photo path is invalid.';
  end if;

  if v_path !~ (
    '^' || v_user_id::text || '/avatar(-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?[.](jpg|png|webp)$'
  ) then
    raise exception 'The profile photo must belong to your account.';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'profile-photos'
      and o.name = v_path
  ) then
    raise exception 'The profile photo must be uploaded before it can be saved.';
  end if;

  update public.profiles
  set avatar_path = v_path
  where id = v_user_id;

  if not found then
    raise exception 'Your profile was not found.';
  end if;
end;
$$;

revoke all on function public.set_my_avatar_path(text) from public, anon;
grant execute on function public.set_my_avatar_path(text) to authenticated;

-- Make the new RPC visible to PostgREST immediately.
notify pgrst, 'reload schema';
