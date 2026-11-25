-- Persist review decisions for recommendations derived from the live IMS mirror.
-- Recommendation content stays calculated from public.ims_live_records; this table
-- stores only the authenticated user's latest DSS decision for each data snapshot.
begin;

create table if not exists public.dss_recommendation_actions (
  recommendation_key text primary key check (length(recommendation_key) between 12 and 255),
  branch text not null check (length(trim(branch)) between 1 and 120),
  product text not null check (length(trim(product)) between 1 and 120),
  recommendation_type text not null check (recommendation_type in ('restock', 'hold')),
  status text not null check (status in ('approved', 'on_hold')),
  acted_by uuid not null references auth.users(id) on delete cascade,
  acted_at timestamptz not null default now()
);

create index if not exists dss_recommendation_actions_branch_acted_idx
  on public.dss_recommendation_actions (lower(branch), acted_at desc);

alter table public.dss_recommendation_actions enable row level security;
drop policy if exists dss_recommendation_actions_read on public.dss_recommendation_actions;
create policy dss_recommendation_actions_read
  on public.dss_recommendation_actions
  for select to authenticated
  using (
    public.has_permission('decision_recs')
    and (
      public.is_owner()
      or lower(branch) = lower((select p.branch from public.profiles p where p.id = auth.uid()))
    )
  );

revoke all on public.dss_recommendation_actions from public, anon, authenticated;
grant select on public.dss_recommendation_actions to authenticated;

create or replace function public.set_dss_recommendation_status(
  p_recommendation_key text,
  p_branch text,
  p_product text,
  p_recommendation_type text,
  p_status text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_branch text := trim(coalesce(p_branch, ''));
  v_product text := trim(coalesce(p_product, ''));
  v_key text := trim(coalesce(p_recommendation_key, ''));
  v_branch_slug text;
  v_product_slug text;
  v_saved public.dss_recommendation_actions;
begin
  if auth.uid() is null then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;
  if not public.has_permission('decision_recs') then
    raise exception using errcode = '42501', message = 'Decision Recommendations permission required';
  end if;
  if v_branch = '' or length(v_branch) > 120 or v_product = '' or length(v_product) > 120 then
    raise exception using errcode = '22023', message = 'A valid branch and product are required';
  end if;
  if p_recommendation_type is null or p_recommendation_type not in ('restock', 'hold')
     or p_status is null or p_status not in ('approved', 'on_hold') then
    raise exception using errcode = '22023', message = 'Invalid recommendation decision';
  end if;
  if (p_recommendation_type = 'restock' and p_status <> 'approved')
     or (p_recommendation_type = 'hold' and p_status <> 'on_hold') then
    raise exception using errcode = '22023', message = 'Decision status does not match the recommendation type';
  end if;
  if length(v_key) > 255 or v_key !~ '^v1:[a-z0-9-]{1,80}:[a-z0-9-]{1,80}:(restock|hold):[0-9]{4}-[0-9]{2}-[0-9]{2}:[0-9]+:[0-9]+:[0-9]+$' then
    raise exception using errcode = '22023', message = 'Invalid recommendation key';
  end if;

  v_branch_slug := left(trim(both '-' from regexp_replace(lower(v_branch), '[^a-z0-9]+', '-', 'g')), 80);
  v_product_slug := left(trim(both '-' from regexp_replace(lower(v_product), '[^a-z0-9]+', '-', 'g')), 80);
  if v_branch_slug = '' or v_product_slug = ''
     or split_part(v_key, ':', 2) <> v_branch_slug
     or split_part(v_key, ':', 3) <> v_product_slug
     or split_part(v_key, ':', 4) <> p_recommendation_type then
    raise exception using errcode = '22023', message = 'Recommendation key does not match its branch, product, or type';
  end if;

  if not public.is_owner() and not exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and lower(trim(coalesce(p.branch, ''))) = lower(v_branch)
  ) then
    raise exception using errcode = '42501', message = 'You can only update recommendations for your assigned branch';
  end if;

  insert into public.dss_recommendation_actions as current_action
    (recommendation_key, branch, product, recommendation_type, status, acted_by, acted_at)
  values
    (v_key, v_branch, v_product, p_recommendation_type, p_status, auth.uid(), now())
  on conflict (recommendation_key) do update
    set status = excluded.status,
        acted_by = excluded.acted_by,
        acted_at = now()
    where lower(current_action.branch) = lower(excluded.branch)
      and current_action.product = excluded.product
      and current_action.recommendation_type = excluded.recommendation_type
  returning * into v_saved;

  if not found then
    raise exception using errcode = '22023', message = 'Recommendation key is already associated with a different record';
  end if;

  return jsonb_build_object(
    'recommendation_key', v_saved.recommendation_key,
    'status', v_saved.status,
    'acted_at', v_saved.acted_at
  );
end;
$$;

revoke all on function public.set_dss_recommendation_status(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.set_dss_recommendation_status(text, text, text, text, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'dss_recommendation_actions'
     ) then
    execute 'alter publication supabase_realtime add table public.dss_recommendation_actions';
  end if;
end;
$$;

commit;
