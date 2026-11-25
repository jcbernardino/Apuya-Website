# Live database activation and verification

Run this procedure only against the **Apuya DSS** Supabase project. Confirm the project reference in the Supabase dashboard is `afvqcecvjtctszihvbwe`; do not run these scripts in the separate iWeb IMS project. These migrations add only per-user notification read markers and DSS-owned verified branch coordinates. They do not edit IMS mirror records.

## 1. Preflight

In the Apuya DSS SQL Editor, run this metadata-only check. Stop if the expected existing DSS helpers or Realtime publication are absent, or if either new table already exists in a partial/unknown state; inspect before applying anything.

```sql
select
  to_regclass('public.profiles') as profiles_table,
  to_regclass('public.role_permissions') as role_permissions_table,
  to_regclass('public.ims_live_records') as ims_mirror_table,
  to_regclass('public.dss_notification_reads') as notification_reads_table,
  to_regclass('public.dss_branch_locations') as branch_locations_table,
  to_regprocedure('public.is_owner()') as owner_helper,
  to_regprocedure('public.has_permission(text)') as permission_helper;

select pubname
from pg_publication
where pubname = 'supabase_realtime';
```

The first three tables, both helpers, and `supabase_realtime` should exist. The two `dss_*` tables should be absent before first installation. If state differs, do not rerun blindly.

## 2. Apply the two scoped migrations

From the DSS SQL Editor, open and execute the full contents of these files **one at a time and in this order**:

1. `supabase/dashboard-notification-reads.sql`
2. `supabase/branch-locations-and-clustering.sql`

Do not execute the entire `supabase/schema.sql` for this activation. It contains broader project setup unrelated to these features. Review the SQL Editor's result for errors after each file.

## 3. Verify tables, RLS, grants, and Realtime

Run this metadata-only check after applying both scripts:

```sql
select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('dss_notification_reads', 'dss_branch_locations')
order by c.relname;

select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('dss_notification_reads', 'dss_branch_locations')
order by tablename, policyname;

select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('dss_notification_reads', 'dss_branch_locations')
order by table_name, grantee, privilege_type;

select pubname, schemaname, tablename
from pg_publication_tables
where pubname = 'supabase_realtime'
  and schemaname = 'public'
  and tablename in ('dss_notification_reads', 'dss_branch_locations')
order by tablename;
```

Confirm RLS is enabled on both tables; notification policies only allow an authenticated user to select/insert their own markers; branch coordinates are readable only with `kmeans_clustering` permission and manageable only by an owner; `anon` has no table grants; and both tables appear in `supabase_realtime`.

## 4. Add only verified branch locations

First list the exact branch labels present in the live inventory mirror:

```sql
select distinct btrim(branch) as branch_name
from public.ims_live_records
where source_table = 'inventory_entries'
  and is_deleted = false
  and nullif(btrim(branch), '') is not null
order by branch_name;
```

For each location, independently verify the official address and coordinates (for example, against an official business listing or authoritative map pin). Never use guessed coordinates. Insert only after replacing every placeholder below with verified values. `updated_by` must be the UUID of the DSS owner who reviewed the location; obtain that UUID from the administrator without sharing it in chat or source control.

```sql
insert into public.dss_branch_locations
  (branch_name, latitude, longitude, verified_address, verification_source, updated_by)
values
  ('<exact IMS branch label>', <verified latitude>, <verified longitude>,
   '<verified address>', '<URL used to verify the location>', '<DSS owner UUID>');
```

The database checks coordinate bounds and required verification fields, but those checks cannot prove that a pin is geographically correct. Preserve the source URL and verification date for audit. Do not add locations that are not present in IMS or otherwise confirmed by the business owner.

## 5. Verify with signed-in app sessions

- Sign in to DSS as an owner. Open Dashboard notifications, mark one current alert read, refresh the page, and confirm that alert remains read. Confirm the unread count changes. “Unread” is represented by the absence of the signed-in user's marker.
- If another safe test account is available, confirm it still sees that same alert as unread. Never use another user's session or mark the real owner's alerts read as a test.
- Sign in as a user with `kmeans_clustering` permission and confirm verified locations load and the map/table show clusters computed from those coordinates. Change a verified test location only if it is safe and owner-approved, then confirm the app refreshes from Realtime (or its polling fallback). Restore the original verified value after the test.
- Sign in as a user without `kmeans_clustering`; confirm branch coordinates are not exposed to that user. Confirm only owners can add or edit coordinates.
- If the mirror has no current alert or no verified coordinates have been added, expect the existing empty/insufficient-data state; do not seed sample business data to make the UI look populated.

## Completion criteria

Activation is complete only after the SQL checks pass, both signed-in permission checks pass, notification read state persists after refresh, and Strategic Analytics computes clusters from owner-verified real coordinates. This procedure does not verify IMS outbox dispatch or acknowledgement; that requires a separate safe source-side IMS test record and deployed bridge credentials.
