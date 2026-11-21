-- Branch Managers may use all modules except User Access & Security.
-- This updates existing role rows as well as inserting any missing rows.
insert into public.role_permissions (role, feature, allowed)
values
  ('branch_manager', 'kpi_dashboard', true),
  ('branch_manager', 'demand_forecast', true),
  ('branch_manager', 'kmeans_clustering', true),
  ('branch_manager', 'decision_recs', true),
  ('branch_manager', 'tank_tracking', true),
  ('branch_manager', 'trip_accountability', true),
  ('branch_manager', 'ims_sync', true),
  ('branch_manager', 'user_management', false),
  ('branch_manager', 'reports', true)
on conflict (role, feature) do update
set allowed = excluded.allowed,
    updated_at = now();
