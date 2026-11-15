# iMOBILE APUYA — Temporary IMS API Contract

## Purpose

This contract describes the Supabase API surface used by the temporary web IMS. It can be used as the starting agreement when the other group begins connecting its mobile application.

## Base URL and authentication

Base URL:

```text
https://YOUR_PROJECT_REF.supabase.co/rest/v1
```

Requests must include:

```http
apikey: YOUR_SUPABASE_ANON_OR_PUBLISHABLE_KEY
Authorization: Bearer USER_ACCESS_TOKEN
Content-Type: application/json
```

Use the signed-in user's Supabase access token. Never embed the service-role key in a mobile app, browser, repository, or shared file. Row Level Security (RLS) enforces the signed-in user's role and branch access.

## Read endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/ims_branches?select=*` | Active branches and warehouse locations |
| GET | `/ims_products?select=*` | LPG and accessory catalogue |
| GET | `/ims_inventory_balances?select=*` | Full, empty, and defective balances |
| GET | `/ims_stock_movements?select=*` | Append-only stock movement ledger |
| GET | `/ims_sales?select=*` | Sales transactions |
| GET | `/ims_stock_transfers?select=*` | Completed location transfers |
| GET | `/ims_stock_requests?select=*` | Branch stock requests |
| GET | `/ims_daily_reports?select=*` | Branch daily reports |
| GET | `/ims_physical_counts?select=*` | Physical count snapshots and variances |
| GET | `/tanks?select=*` | Individual tank assets shared with DSS |
| GET | `/ims_tank_movements?select=*` | Individual tank movement history |

Supabase PostgREST supports filters such as `branch_id=eq.<uuid>`, `created_at=gte.<timestamp>`, and ordering/limits. The caller should request only fields needed by the screen.

## Transactional RPC endpoints

Send a `POST` request to `/rpc/<function_name>` with a JSON body matching the parameters below.

### Record a stock movement

`POST /rpc/ims_apply_stock_movement`

```json
{
  "p_branch_id": "BRANCH_UUID",
  "p_product_id": "PRODUCT_UUID",
  "p_movement_type": "stock_in",
  "p_quantity": 20,
  "p_reference_no": "PO-001",
  "p_notes": "Received at warehouse"
}
```

Allowed movement types: `stock_in`, `stock_out`, `empty_in`, `empty_out`, `defective_in`, `defective_out`, `refill`.

### Record a sale

`POST /rpc/ims_record_sale`

```json
{
  "p_branch_id": "BRANCH_UUID",
  "p_product_id": "PRODUCT_UUID",
  "p_quantity": 2,
  "p_unit_price": 1200.00,
  "p_payment_status": "Paid",
  "p_customer_name": "Walk-in Customer"
}
```

A successful sale atomically checks and deducts full stock, creates the sale, writes the movement ledger, and creates a pending record in the DSS IMS Integration & Validation module.

### Create a branch stock request

`POST /rpc/ims_create_stock_request`

```json
{
  "p_branch_id": "BRANCH_UUID",
  "p_product_id": "PRODUCT_UUID",
  "p_quantity": 12,
  "p_notes": "Replenishment request"
}
```

### Review a stock request and create its transfer draft

`POST /rpc/ims_review_stock_request`

```json
{
  "p_request_id": "REQUEST_UUID",
  "p_status": "Approved",
  "p_remarks": "Approved for dispatch"
}
```

Allowed review statuses: `Approved`, `Rejected`.

`POST /rpc/ims_fulfill_stock_request`

```json
{
  "p_request_id": "REQUEST_UUID"
}
```

Creating a transfer from an approved request creates a `DRAFT` transfer from the active `Warehouse` location. It does not change stock yet. The transfer must pass through `PREPARED`, `RELEASED`, `IN_TRANSIT`, and `RECEIVED`. Inventory changes only when receipt is confirmed.

### Create a direct stock-transfer draft

`POST /rpc/ims_transfer_full_stock`

```json
{
  "p_from_branch_id": "WAREHOUSE_UUID",
  "p_to_branch_id": "BRANCH_UUID",
  "p_product_id": "PRODUCT_UUID",
  "p_quantity": 12,
  "p_notes": "Approved stock transfer"
}
```

### Advance a stock transfer

`POST /rpc/ims_advance_stock_transfer`

```json
{
  "p_transfer_id": "TRANSFER_UUID",
  "p_next_status": "PREPARED"
}
```

Allowed transitions: `DRAFT` → `PREPARED` → `RELEASED` → `IN_TRANSIT` → `RECEIVED`. A transfer may be cancelled before receipt. Inventory balances are updated only at `RECEIVED`.

### Record a physical count

`POST /rpc/ims_record_physical_count`

```json
{
  "p_branch_id": "BRANCH_UUID",
  "p_product_id": "PRODUCT_UUID",
  "p_actual_full": 48,
  "p_actual_empty": 11,
  "p_actual_defective": 1,
  "p_notes": "Physical verification"
}
```

This stores system-versus-actual values and variances. It does not automatically adjust inventory.

### Record a tank movement

`POST /rpc/ims_move_tank`

```json
{
  "p_tank_id": "TK-0100",
  "p_to_location": "Daet",
  "p_to_status": "empty",
  "p_movement_type": "Customer Delivery",
  "p_reference_no": "TRIP-001",
  "p_notes": "Returned empty"
}
```

### Review a daily report

`POST /rpc/ims_review_daily_report`

```json
{
  "p_report_id": "REPORT_UUID",
  "p_status": "Validated",
  "p_remarks": "Figures checked"
}
```

Allowed statuses: `Validated`, `Flagged`.

## Role rules

- Owner: all locations and management functions.
- Branch Manager: assigned branch only; view stock, record sales, submit daily reports, and request stock.
- Inventory Checker: all locations; record stock movements and physical counts, track tank movement, review reports/requests, and advance approved transfers through receipt.

The database functions perform server-side role and branch checks. Hiding a button in the UI is not the security boundary.

## Integration contract to confirm with the mobile group

Before connecting their mobile application, both teams must agree on:

1. The same Supabase project or a documented server-side adapter between their MySQL database and this Supabase project.
2. Authentication method and how user access tokens are obtained and refreshed.
3. Canonical branch IDs and exact branch names.
4. Canonical product IDs/SKUs and unit conventions.
5. Transaction IDs and idempotency behavior to prevent duplicate sales.
6. Whether the mobile app writes directly to these RPC functions or sends data to a trusted server-side integration service.
7. Retry rules and conflict handling when a device is offline.

This temporary implementation is online-only. Offline queueing and automatic conflict-safe synchronization must be designed and tested separately before the mobile app uses it in production.
