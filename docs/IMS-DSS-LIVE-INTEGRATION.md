# Live IMS → DSS installation checklist

This bridge is additive and one-way. It mirrors IMS inventory entries, aggregate tank movements, and daily reports to a read-only DSS table. Branch names stay as they are; there is no province selection. The existing CSV sale validation tools continue to work.

## Deploy in this order

1. In the **DSS** Supabase project, confirm the base schema and `public.ims_sync_runs` / `public.ims_transaction_records` exist. If they do not, run `supabase/ims-integration.sql` after the DSS base schema and access-security setup.
2. In the DSS SQL Editor, run `supabase/migrations/20261123090000_ims_live_mirror.sql`.
3. Deploy the DSS function from `supabase/functions/ims-sync-ingest/index.ts`. Its `supabase/config.toml` entry has gateway JWT verification turned off because IMS database requests are service-to-service; the function checks the private bridge header itself.
4. In the DSS project’s Edge Function secrets, add:
   - `IMS_BRIDGE_SECRET`: a random secret with at least 32 random bytes.
   - `IMS_SOURCE_ACK_URL`: `https://gpwawyibgewysztdrnst.supabase.co/functions/v1/ims-sync-ack`.
5. In the **IMS** Supabase project, deploy `supabase/functions/ims-sync-ack/index.ts`. The function uses that project's built-in server-side service key; it does not need an API key in the source files.
6. In the IMS SQL Editor, run `supabase/migrations/20261123090000_dss_live_bridge.sql`. This installs an outbox, row triggers, a retry schedule, and a one-time queue of existing source rows.
7. Still in the IMS SQL Editor, store the DSS ingest endpoint and the same random secret in Vault (replace the placeholder locally; do not save a filled-in copy in the repository):

```sql
select vault.create_secret(
  'https://afvqcecvjtctszihvbwe.supabase.co/functions/v1/ims-sync-ingest',
  'ims_dss_ingest_url'
);

select vault.create_secret(
  '<same-long-random-secret-as-the-DSS-function-secret>',
  'ims_dss_bridge_secret'
);
```

8. Open the DSS IMS Integration & Validation page. The Live IMS Operations table should show the queued source records. Add or update a normal IMS entry and confirm it appears in DSS after the event is delivered. Realtime updates use the DSS `supabase_realtime` publication.

Supabase must have the `pg_net`, `pg_cron`, and Vault extensions enabled in the IMS project. The migration creates them if the project allows it. If extension creation is restricted, enable them under Database → Extensions, then rerun the migration. The migration is safe to rerun: it recreates its named triggers/job and does not duplicate the initial backfill.

## Branch access

The DSS page uses each DSS user’s own session. Its mirror policy requires `ims_sync` and allows either the business owner or a user whose assigned branch matches the mirrored branch. The bridge does not share IMS Auth accounts with DSS or grant users any additional DSS feature access.

## If the status stays pending

- Confirm both function deployments completed and the secret values match exactly.
- Confirm the IMS Vault entry names are exactly `ims_dss_ingest_url` and `ims_dss_bridge_secret`.
- Inspect `public.ims_sync_outbox`: `synced_at` should be populated after a successful acknowledgement. `attempts` and `next_attempt_at` show retry activity.
- Inspect the Supabase Edge Function logs for `ims-sync-ingest` and `ims-sync-ack`.
- Confirm that the signed-in DSS role has `ims_sync`; RLS intentionally hides records outside a branch assignment.

Do not put service keys or the shared secret in `public/js`, browser local storage, source control, or a `.env` file inside the ZIP/archive.
