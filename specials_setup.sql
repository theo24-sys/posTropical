-- ─────────────────────────────────────────────────────────────────────────────
-- One offer per day: Friday shakes, Saturday pizza, Sunday iced coffee
--
-- Adds the per-item special-price columns to menu_items, splits the combined
-- shake into Vanilla / Strawberry / Chocolate, and sets this week's windows.
-- Safe to re-run. All times are Nairobi (UTC+3); promo_end is exclusive, so a
-- window ending 2026-12-05T00:00:00+03 covers exactly Friday.
--
-- The app reads these columns in DB.getMenuItems() and charges the special in
-- addToCart (see effectivePrice() in constants.ts), so no price is ever
-- overwritten and nothing has to be reset by hand when the window ends.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Columns ------------------------------------------------------------------
alter table public.menu_items add column if not exists promo_price numeric;
alter table public.menu_items add column if not exists promo_start timestamptz;
alter table public.menu_items add column if not exists promo_end   timestamptz;
alter table public.menu_items add column if not exists promo_label text;

-- 2. Shake split --------------------------------------------------------------
-- One row can hold only one price, so vanilla cannot stay at 450 while the
-- other two drop to 380. All three keep 450 as the real price; only the promo
-- columns make them 380 on Fridays.
insert into public.menu_items
  (id, name, price, category, description, stock, low_stock_threshold, image)
values
  ('sh_van',   'Vanilla Shake',    450, 'SHAKES', 'Vanilla ice cream blended with chilled milk.', 40, 10,
   'https://images.unsplash.com/photo-1577805947697-89e18249d767?auto=format&fit=crop&w=600&q=80'),
  ('sh_straw', 'Strawberry Shake', 450, 'SHAKES', 'Strawberry ice cream blended with chilled milk.', 40, 10,
   'https://images.unsplash.com/photo-1577805947697-89e18249d767?auto=format&fit=crop&w=600&q=80'),
  ('sh_choc',  'Chocolate Shake',  450, 'SHAKES', 'Chocolate ice cream blended with chilled milk.', 40, 10,
   'https://images.unsplash.com/photo-1577805947697-89e18249d767?auto=format&fit=crop&w=600&q=80')
on conflict (id) do update
  set name     = excluded.name,
      category = excluded.category,
      image    = excluded.image;

-- Retire the combined item. Saved transactions keep their own copy of the
-- item name/price, so past bills and reports are unaffected.
delete from public.menu_items where id = 'sh_flav';

-- 3. FRIDAY 4 Dec 2026 — shakes 380 ------------------------------------------
-- Vanilla (sh_van) gets no row: it stays 450.
update public.menu_items
   set promo_price = 380,
       promo_label = 'Friday Shake',
       promo_start = '2026-12-04T00:00:00+03',
       promo_end   = '2026-12-05T00:00:00+03'
 where id in ('sh_straw', 'sh_choc', 'sh_esp');

-- 4. SATURDAY 5 Dec 2026 — pizza large 1300, medium (small) 1000 --------------
update public.menu_items
   set promo_price = 1300,
       promo_label = 'Saturday Pizza',
       promo_start = '2026-12-05T00:00:00+03',
       promo_end   = '2026-12-06T00:00:00+03'
 where id in ('pz_margherita_l', 'pz_bbq_beef_l', 'pz_bbq_chick_l',
              'pz_hawaiian_l', 'pz_veg_l');

update public.menu_items
   set promo_price = 1000,
       promo_label = 'Saturday Pizza',
       promo_start = '2026-12-05T00:00:00+03',
       promo_end   = '2026-12-06T00:00:00+03'
 where id in ('pz_margherita_m', 'pz_bbq_beef_m', 'pz_bbq_chick_m',
              'pz_hawaiian_m', 'pz_veg_m');

-- 5. SUNDAY 6 Dec 2026 — iced 350, flavoured iced 400 -------------------------
-- Iced Coffee (ice_cof) is deliberately absent: it is 300 today, so 350 would
-- be a price increase rather than a special.
update public.menu_items
   set promo_price = 350,
       promo_label = 'Sunday Iced',
       promo_start = '2026-12-06T00:00:00+03',
       promo_end   = '2026-12-07T00:00:00+03'
 where id in ('ice_lat', 'ice_moc', 'ice_mat_cla');

update public.menu_items
   set promo_price = 400,
       promo_label = 'Sunday Flavoured',
       promo_start = '2026-12-06T00:00:00+03',
       promo_end   = '2026-12-07T00:00:00+03'
 where id in ('ice_flav', 'ice_mat_frap');

-- 6. Next week: change the three dates in steps 3-5 and re-run ----------------
--
-- To cancel a special early, clear it on those items:
-- update public.menu_items
--    set promo_price = null, promo_start = null, promo_end = null, promo_label = null
--  where promo_label = 'Saturday Pizza';
--
-- Check what is live right now:
-- select id, name, price, promo_price, promo_label, promo_start, promo_end
--   from public.menu_items
--  where promo_price is not null
--  order by promo_start, id;
