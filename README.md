# Apuya-Website

## Profile photo setup

After applying `supabase/schema.sql` and `supabase/access-security.sql`, run
`supabase/profile-photos.sql` once in the Supabase SQL Editor. It adds the
profile photo field, configures a private `profile-photos` bucket, and limits
uploads and replacements to each signed-in user's own folder. The app uses
short-lived signed URLs to display profile photos.
