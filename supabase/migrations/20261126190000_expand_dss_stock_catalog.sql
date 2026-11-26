-- Allow the current IMS stock catalog in native DSS stock records.
-- Keep the existing DSS size codes so saved batches retain their original keys.
begin;

alter table public.inventory_records
  drop constraint if exists inventory_records_product_check,
  add constraint inventory_records_product_check
  check (product in (
    'T-PHNX', 'PREMIUM', 'T-GASUL', 'TOWN GRIPO', 'T-SOLANE', 'PHNX GRIPO', 'PHNX SALPAK', 'FIESTA',
    '5kg', '11kg', 'TOWNPO', '50kg', 'MEDIUM', '2.7 KG', 'DEFECTIVE', 'PHNXPO',
    'PHNXPAK', 'PHNX 50', 'ISLAND', 'ISLAND GAS', 'REGASCO', 'SEAGAS', 'PRYCEGAS', 'ECOSAVERS',
    'PETRON', 'SOLANE', 'MABUHAY GAS', 'BRENT/SUPERKALAN', '22kg'
  ));

commit;
