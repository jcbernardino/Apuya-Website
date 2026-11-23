# iMobileApuya IMS ↔ DSS live bridge

## System boundary

IMS and DSS have separate Supabase projects and separate Auth users. This bridge sends a read-only copy of IMS operational records to DSS; it does not merge user accounts or write DSS decisions back into IMS.

The bridge is branch-based. It does not add a province field or province selector.

## Records shared by the bridge

The source tables that currently exist in iMobileApuya are:

| IMS table | DSS mirror | Meaning |
| --- | --- | --- |
| `inventory_entries` | `ims_live_records` (`source_table = inventory_entries`) | Product stock counts and movements |
| `tank_transactions` | `ims_live_records` (`source_table = tank_transactions`) | Aggregate tank releases and returns, including trip and rider fields |
| `daily_reports` | `ims_live_records` (`source_table = daily_reports`) | Submitted branch inventory and tank summaries |

The source database does not currently store sale-level transaction records or a product catalogue keyed to the DSS cylinder-size IDs. Therefore, the bridge does not fabricate sales, monetary totals, product IDs, or province data. The existing CSV import, DSS reference comparison, discrepancy review, and export remain the sale-level validation path.

The mirror is keyed by `(source_table, source_record_id)`. Event timestamps prevent a delayed retry from replacing a newer row. Deletes are represented as soft-delete events in DSS. Existing IMS rows are queued once when the source migration is installed; later insert, update, and delete events enter the same outbox.

## Event flow

1. IMS triggers write a minimized row snapshot to `public.ims_sync_outbox`.
2. `pg_net` posts events to the DSS `ims-sync-ingest` Edge Function. A `pg_cron` job retries outstanding outbox rows.
3. The DSS function validates the shared secret and source table, applies an idempotent update through `public.apply_ims_live_event`, and records the event in `ims_sync_runs`.
4. The DSS function acknowledges the event through the IMS `ims-sync-ack` Edge Function. If acknowledgement fails, IMS safely retries and DSS de-duplicates the event.
5. The DSS page reads `ims_live_records` through the signed-in user's session and subscribes to Supabase Realtime. Row-level security limits branch users to their assigned branch; the owner can see all permitted branches.

The source auth IDs are removed from mirrored snapshots. Secrets and service keys never belong in browser JavaScript, CSV templates, or source control.

## API endpoints

Both functions accept `POST` JSON and check `x-ims-bridge-secret`. Gateway JWT verification is disabled only because database-to-function calls do not have a user's JWT; the function itself rejects requests without the private shared secret.

### IMS → DSS ingest

`POST https://afvqcecvjtctszihvbwe.supabase.co/functions/v1/ims-sync-ingest`

```json
{
  "event_id": "OUTBOX_EVENT_UUID",
  "operation": "INSERT",
  "table_name": "inventory_entries",
  "source_record_id": "IMS_ROW_UUID",
  "branch": "Daet",
  "source_event_at": "2026-11-23T08:15:00Z",
  "record": { "id": "IMS_ROW_UUID", "branch_name": "Daet", "product": "T-PHNX" }
}
```

Allowed `table_name` values are `inventory_entries`, `tank_transactions`, and `daily_reports`; allowed operations are `INSERT`, `UPDATE`, and `DELETE`.

### DSS → IMS acknowledgement

`POST https://gpwawyibgewysztdrnst.supabase.co/functions/v1/ims-sync-ack`

```json
{ "event_id": "OUTBOX_EVENT_UUID" }
```

## Install and secure

Read `IMS-DSS-LIVE-INTEGRATION.md` for the ordered deployment checklist. Run the DSS mirror migration only after the DSS base schema and existing IMS CSV integration tables exist. Run the IMS outbox migration only after the iMobileApuya runtime migration.

The IMS project stores the DSS ingest URL and shared bridge secret in Supabase Vault. The DSS project stores the same secret and the IMS acknowledgement URL in Edge Function secrets. Keep a long random secret, use the same value in both projects, and rotate both sides together.

## Access controls

- DSS clients receive `SELECT` access only; only the server-side function can write the mirror.
- DSS row-level security requires the existing `ims_sync` permission and checks `profiles.branch` for non-owners.
- IMS clients cannot read or update the outbox. The database trigger and acknowledgement function operate server-side.
- The sync is one-way. DSS edits, validation state, users, and analytics do not update IMS source records.
