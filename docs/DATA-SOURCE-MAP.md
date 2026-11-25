# Apuya DSS data source map

This map distinguishes operational records mirrored from iWeb Apuya IMS from records that DSS staff create and manage locally. The two Supabase projects and their users remain separate.

## IMS source records mirrored into DSS

The authenticated Apuya DSS client reads `public.ims_live_records`. Each row identifies an IMS `source_table`, source record ID, branch, source event time, record payload, and deletion state. DSS treats this mirror as read-only.

| IMS source | Used by DSS |
| --- | --- |
| `inventory_entries` | Dashboard items sold, latest physical stock, forecasts, stock alerts, strategic demand analysis, recommendations, and sales-free Items Sold reports. Only fields actually present in the mirrored payload can be calculated. |
| `tank_transactions` | Dashboard empty-tank releases and returns, inventory variance/empty checks, and IMS sync history. |
| `daily_reports` | IMS synchronization history/validation views where the mirrored fields support the selected comparison. It is not automatically a DSS-managed report or a source for unrelated metrics. |

The bridge outbox is owned by the IMS project. `public.ims_sync_outbox` dispatches source events to the DSS `ims-sync-ingest` function. DSS mirrors/de-duplicates the event and calls the IMS `ims-sync-ack` function. UI refresh and Supabase Realtime reflect rows already mirrored into DSS; they do not themselves start or prove source delivery.

## DSS-managed records

These tables are created or changed by DSS workflows and do not automatically become IMS records:

| DSS table | Owner of the data |
| --- | --- |
| `inventory_records` | DSS stock-record form; separate from the IMS `inventory_entries` mirror. |
| `tanks` | DSS tank-asset tracking records. IMS movement events are separate and arrive under `tank_transactions`. |
| `trips` | DSS delivery plans, vehicle and driver details, trip status/progress, approvals, and saved route data. These are not live vehicle GPS readings. |
| `dss_recommendation_actions` | DSS decisions (approve/hold/dismiss) for recommendations derived from IMS source data. Decisions do not update IMS stock. |
| `dss_notification_reads` | Per-user read markers for alerts currently derived from IMS mirror data; alert text is not copied into this table. |
| `dss_branch_locations` | Owner-maintained, verified branch addresses and coordinates used by the Strategic Analytics K-Means calculation. No coordinates are seeded by this project. |
| `profiles`, role/permission tables, and profile photo storage | DSS identity, access control, and private profile photos. |

## Important interpretation

“Real-time” means the DSS view refreshes when a mirrored row changes through Supabase Realtime, with a polling fallback where configured. It does not guarantee instant IMS delivery. The IMS outbox, deployed functions, Supabase extensions/secrets, successful acknowledgement, and a harmless end-to-end event must be verified separately in the live projects.

The DSS offline-demo seeds are only a local fallback when Supabase is not configured. They must not be interpreted as live business data.
