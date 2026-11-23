-- Run after schema.sql to enable batch-level inventory reconciliation.
-- Existing rows remain intact; they show as unbatched and not yet physically counted.
alter table public.inventory_records
  add column if not exists batch_number text,
  add column if not exists physical_count integer
    check (physical_count is null or physical_count >= 0);

-- Allow multiple batch records for a product/branch while preventing duplicates.
drop index if exists public.inventory_product_branch_uq;
create unique index if not exists inventory_product_branch_batch_uq
  on public.inventory_records (product, lower(branch), lower(batch_number))
  where batch_number is not null;
create unique index if not exists inventory_product_branch_legacy_uq
  on public.inventory_records (product, lower(branch))
  where batch_number is null;
