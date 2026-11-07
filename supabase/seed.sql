-- OPTIONAL sample data (same as the demo numbers). Run AFTER schema.sql.
-- Skip this file if you want to start with empty tables.

insert into public.inventory_records (product, branch, beginning, additional, remaining, safety_level) values
  ('11kg', 'Daet',             480,   0, 120, 500),
  ('5kg',  'San Lorenzo Ruiz', 600,   0, 380, 400),
  ('11kg', 'Pambuhan',         800, 200, 610, 400),
  ('50kg', 'Basud',            120,   0,  95,  80),
  ('5kg',  'Magang',           700, 100, 540, 300)
on conflict do nothing;

insert into public.tanks (id, size, status, location) values
  ('TK-0042', '11kg', 'full',      'Daet'),
  ('TK-0081', '5kg',  'empty',     'Pambuhan'),
  ('TK-0019', '50kg', 'defective', 'Magang'),
  ('TK-0055', '11kg', 'full',      'Alawihao'),
  ('TK-0056', '11kg', 'full',      'San Roque')
on conflict do nothing;

insert into public.trips (id, driver, vehicle_type, make, plate, from_place, to_place, full_goods, empties, time_in, time_out, status, progress) values
  ('#TRP-201', 'J. Avila',      'Truck',  'Isuzu',      'XPJ440', 'Daet', 'Jose Panganiban',   120, 118, '08:00', '13:45', 'closed',  100),
  ('#TRP-202', 'M. Dela Cruz',  'L300',   'Mitsubishi', 'XPJ332', 'Daet', 'Mercedes (Pambuhan)', 85,  72, '09:30', null,    'enroute',  55),
  ('#TRP-203', 'B. Santos',     'Hauler', 'Hino',       'XPJ219', 'Daet', 'Labo',              200, null, '11:00', null,    'pending',   0)
on conflict do nothing;

-- next new trip will be #TRP-204
select setval('public.trip_no_seq', 203);
