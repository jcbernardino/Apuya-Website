-- OPTIONAL DEMONSTRATION DATA ONLY.
-- Run only in a development/demo Supabase project.
-- All quantities, sales, and reports below are invented sample records, not APUYA actuals.
-- Do not run against production/client opening balances.

-- Opening balances for the sample LPG catalogue at the sample locations.
insert into public.ims_inventory_balances(branch_id,product_id,full_qty,empty_qty,defective_qty)
select b.id,p.id,
       case when b.location_type='Warehouse' then 180 else 45 + ((row_number() over(order by b.name,p.sku) * 7)::int % 65) end,
       case when b.location_type='Warehouse' then 35 else 6 + ((row_number() over(order by b.name,p.sku) * 3)::int % 18) end,
       ((row_number() over(order by b.name,p.sku))::int % 4)
from public.ims_branches b
cross join public.ims_products p
where p.category='LPG'
on conflict(branch_id,product_id) do nothing;

-- Accessory quantities use the same on-hand bucket; empty/defective are LPG-only.
insert into public.ims_inventory_balances(branch_id,product_id,full_qty,empty_qty,defective_qty)
select b.id,p.id,25 + ((row_number() over(order by b.name,p.sku) * 5)::int % 35),0,0
from public.ims_branches b
cross join public.ims_products p
where p.category='Accessory'
on conflict(branch_id,product_id) do nothing;

-- Example individual tank assets for the tank-tracking screen.
insert into public.tanks(id,size,status,location) values
 ('IMS-TK-1001','11kg','full','Daet'),
 ('IMS-TK-1002','11kg','empty','Basud'),
 ('IMS-TK-1003','5kg','defective','Main Office / Warehouse'),
 ('IMS-TK-1004','22kg','full','Pambuhan')
on conflict(id) do nothing;

-- A sample sale. The balance is reduced once, and the trigger sends the sale
-- to the existing DSS IMS Integration & Validation monitor as a pending record.
do $$
declare v_branch uuid; v_product uuid;
begin
  select id into v_branch from public.ims_branches where name='Daet';
  select id into v_product from public.ims_products where sku='LPG-GASUL-11';
  if v_branch is not null and v_product is not null
     and not exists(select 1 from public.ims_sales where transaction_no='DEMO-IMS-0001') then
    update public.ims_inventory_balances
       set full_qty=greatest(0,full_qty-2),updated_at=now()
     where branch_id=v_branch and product_id=v_product;
    insert into public.ims_sales(transaction_no,branch_id,product_id,quantity,unit_price,payment_status,customer_name,transaction_date)
    values('DEMO-IMS-0001',v_branch,v_product,2,1200.00,'Paid','Demo Customer',current_date);
    insert into public.ims_stock_movements(branch_id,product_id,movement_type,quantity,reference_no,notes)
    values(v_branch,v_product,'stock_out',2,'DEMO-IMS-0001','Optional sample sale');
  end if;
end $$;

-- A pending sample daily report for owner/checker review.
insert into public.ims_daily_reports(
  branch_id,report_date,beginning_stock,added_stock,full_goods_in,full_goods_out,
  empties_in,empties_out,sold_units,remaining_stock,defective_units,expenses,remarks
)
select id,current_date - 1,52,10,10,0,4,1,2,60,1,350.00,'Optional sample report for demonstration'
from public.ims_branches where name='Daet'
on conflict(branch_id,report_date) do nothing;

-- A pending sample stock request for the approval/fulfillment workflow.
insert into public.ims_stock_requests(request_no,branch_id,product_id,quantity,status,notes)
select 'DEMO-REQ-0001',b.id,p.id,12,'Pending','Optional sample request for demonstration'
from public.ims_branches b cross join public.ims_products p
where b.name='Basud' and p.sku='LPG-GASUL-11'
on conflict(request_no) do nothing;

-- Example tank movement history (insert only once).
insert into public.ims_tank_movements(tank_id,from_location,to_location,from_status,to_status,movement_type,reference_no,notes)
select 'IMS-TK-1002','Main Office / Warehouse','Basud','full','empty','Branch Delivery','DEMO-TANK-0001','Optional sample movement'
where exists(select 1 from public.tanks where id='IMS-TK-1002')
  and not exists(select 1 from public.ims_tank_movements where reference_no='DEMO-TANK-0001');
