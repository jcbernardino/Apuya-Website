# Apuya-Website

## Profile photo setup

After applying `supabase/schema.sql` and `supabase/access-security.sql`, run
`supabase/profile-photos.sql` once in the Supabase SQL Editor. It adds the
profile photo field, configures a private `profile-photos` bucket, and limits
uploads and replacements to each signed-in user's own folder. The app uses
short-lived signed URLs to display profile photos.

## Live dashboard alerts and branch clustering

After `supabase/schema.sql` and `supabase/access-security.sql`, run
`supabase/dashboard-notification-reads.sql` and
`supabase/branch-locations-and-clustering.sql` once in the DSS SQL Editor. The
first stores per-user read markers for alerts derived from the IMS mirror. The
second creates the owner-managed table for verified branch coordinates and
enables Realtime. It intentionally contains no seeded/sample coordinates;
enter only coordinates verified for the real branch address before K-Means can
display clusters.
