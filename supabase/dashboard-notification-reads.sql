-- Per-user read state for notifications derived from current live Dashboard alerts.
-- The alert text and source records remain in the IMS mirror; this table stores
-- only the signed-in user's read marker for a stable alert key.

create table if not exists public.dss_notification_reads (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  notification_key text not null check (length(btrim(notification_key)) between 1 and 512),
  read_at timestamptz not null default now(),
  primary key (user_id, notification_key)
);

alter table public.dss_notification_reads enable row level security;
revoke all on table public.dss_notification_reads from anon, public, authenticated;
grant select, insert on table public.dss_notification_reads to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'dss_notification_reads'
      and policyname = 'Users read only their own notification markers'
  ) then
    execute 'create policy "Users read only their own notification markers"
      on public.dss_notification_reads
      for select to authenticated
      using ((select auth.uid()) = user_id)';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'dss_notification_reads'
      and policyname = 'Users create only their own notification markers'
  ) then
    execute 'create policy "Users create only their own notification markers"
      on public.dss_notification_reads
      for insert to authenticated
      with check ((select auth.uid()) = user_id)';
  end if;
end;
$$;

do $$
begin
  begin
    alter publication supabase_realtime add table public.dss_notification_reads;
  exception when duplicate_object then null;
  end;
end;
$$;
