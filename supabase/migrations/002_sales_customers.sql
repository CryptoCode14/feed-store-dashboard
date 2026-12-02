-- West Slope Farm & Ranch Delta — order board + scale capture
-- Migration 002: customers + sales + weigh-in history (§112).
-- 001 is immutable and stays untouched. 002 SUPERSEDES 001's
-- placeholder feed seed: the five placeholder rows (feed numbers
-- 7-11 with the invented names/prices 001 inserted) are deleted
-- below — but ONLY where the row still matches the placeholder
-- values exactly, so a real feed the store has since entered under
-- the same number is never wiped. The live feed list starts empty
-- and is filled in from Settings; no real names or prices are
-- invented anywhere in this migration.
--
-- STATUS: backend-ready, NOT backend-live. No Supabase project
-- exists yet. When the project exists, run 001 then 002 against it.
-- The app stays local-first until NEXT_PUBLIC_SUPABASE_URL and
-- NEXT_PUBLIC_SUPABASE_ANON_KEY are set (see lib/backend.ts);
-- without them the board works from localStorage and the sync
-- outbox simply waits.

-- Customers: one row per customer number, built up from the front
-- form. The number is the identity (the scale and voice entry use
-- it); name/phone/address are whatever the form last gave.
create table if not exists customers (
  customer_number integer primary key,
  name text not null default '',
  phone text not null default '',
  address text not null default '',
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- Sales: one row per completed order, frozen at ring-up. A sale is
-- recorded exactly once per order (order_id unique); its lines are
-- the DISPLAY lines — captured when a weigh landed, ordered
-- otherwise — so the sale always prices what was actually rung up.
-- Names and prices are frozen on the lines: a later feed rename or
-- price edit never re-prices a sale.
create table if not exists sales (
  id uuid primary key default gen_random_uuid(),
  order_id uuid unique references orders (id) on delete set null,
  customer_number integer not null,
  customer_name text not null default '',
  customer_phone text not null default '',
  customer_address text not null default '',
  delivery boolean not null default false,
  total_amount numeric(10, 2) not null default 0,
  rung_up_at timestamptz not null default now(),
  day date not null default current_date
);

create table if not exists sale_lines (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales (id) on delete cascade,
  feed_number integer not null references feeds (feed_number),
  feed_name text not null,
  qty_lb numeric(10, 2) not null,
  price_per_lb numeric(10, 4) not null default 0,
  amount numeric(10, 2) not null default 0
);

-- Weigh-ins: the weigh events themselves, kept as history even after
-- the order is done (the app's notification list only keeps today,
-- last 20). order_id is nullable: a capture with no matching order
-- is still recorded, never lost. feed_number carries no FK here on
-- purpose: a feed removed from the list must not orphan its weigh
-- history — the feed_name on the line is the frozen record.
create table if not exists weigh_ins (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references orders (id) on delete set null,
  customer_number integer not null,
  received_at timestamptz not null default now(),
  tare_lb numeric(10, 2)
);

create table if not exists weigh_in_lines (
  id uuid primary key default gen_random_uuid(),
  weigh_in_id uuid not null references weigh_ins (id) on delete cascade,
  feed_number integer not null,
  feed_name text not null,
  full_weight_lb numeric(10, 2) not null,
  net_lb numeric(10, 2) not null,
  price_per_lb numeric(10, 4) not null default 0,
  amount numeric(10, 2) not null default 0
);

-- Orders gain the contact fields the front form collects (§112).
-- created_at already exists; done_at already exists (set when the
-- order is marked done — the sale's rung_up_at).
alter table orders add column if not exists customer_phone text not null default '';
alter table orders add column if not exists customer_address text not null default '';

-- Captures gain the order link when the weigh matched one (§112).
-- Nullable: a capture with no matching order still records.
alter table captures add column if not exists order_id uuid;
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'captures_order_id_fk'
  ) then
    alter table captures
      add constraint captures_order_id_fk
      foreign key (order_id) references orders (id) on delete set null;
  end if;
end $$;

create index if not exists sales_day_idx on sales (day, rung_up_at);
create index if not exists sales_customer_idx on sales (customer_number, day);
create index if not exists sale_lines_sale_idx on sale_lines (sale_id);
create index if not exists sale_lines_feed_idx on sale_lines (feed_name, sale_id);
create index if not exists weigh_ins_customer_idx on weigh_ins (customer_number, received_at);
create index if not exists weigh_in_lines_weigh_idx on weigh_in_lines (weigh_in_id);
create index if not exists customers_last_seen_idx on customers (last_seen_at);

-- Reporting views: per-day totals and the per-feed ledger. Pounds
-- add up only within one feed (same rule as the app's per-feed
-- ring-up); dollars are the only number that sums across feeds.
create or replace view sales_by_day as
  select day,
    count(*) as sale_count,
    sum(total_amount) as total_amount
  from sales
  group by day
  order by day desc;

create or replace view sales_by_feed as
  select feed_name,
    sum(qty_lb) as qty_lb,
    sum(amount) as amount,
    count(*) as line_count
  from sale_lines
  group by feed_name
  order by feed_name;

-- Supersede 001's placeholder feed seed: delete the five placeholder
-- rows, but only where the name and price still match the placeholder
-- values exactly. A real feed entered under the same number survives.
delete from feeds
where (feed_number, feed_name, price_per_lb) in (
  (7, 'Cracked Corn', 0.32),
  (8, 'Barley', 0.28),
  (9, 'Layer Pellets', 0.41),
  (10, 'Sweet Feed', 0.36),
  (11, 'Alfalfa Pellets', 0.30)
);

-- Grants (same pattern as 001: anon reads the feed list only;
-- authenticated does everything on the new tables).
grant select, insert, update, delete on customers to authenticated;
grant all on customers to service_role;

grant select, insert, update, delete on sales to authenticated;
grant all on sales to service_role;

grant select, insert, update, delete on sale_lines to authenticated;
grant all on sale_lines to service_role;

grant select, insert, update, delete on weigh_ins to authenticated;
grant all on weigh_ins to service_role;

grant select, insert, update, delete on weigh_in_lines to authenticated;
grant all on weigh_in_lines to service_role;

grant select on sales_by_day to authenticated;
grant select on sales_by_feed to authenticated;

-- Row Level Security (same pattern as 001).
alter table customers enable row level security;
alter table sales enable row level security;
alter table sale_lines enable row level security;
alter table weigh_ins enable row level security;
alter table weigh_in_lines enable row level security;

-- Policies are guarded (no IF NOT EXISTS for CREATE POLICY): the
-- migration must stay re-runnable, so each policy is created only
-- when pg_policies does not already list it.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'customers' and policyname = 'customers all authenticated') then
    create policy "customers all authenticated" on customers for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sales' and policyname = 'sales all authenticated') then
    create policy "sales all authenticated" on sales for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'sale_lines' and policyname = 'sale_lines all authenticated') then
    create policy "sale_lines all authenticated" on sale_lines for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'weigh_ins' and policyname = 'weigh_ins all authenticated') then
    create policy "weigh_ins all authenticated" on weigh_ins for all to authenticated using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'weigh_in_lines' and policyname = 'weigh_in_lines all authenticated') then
    create policy "weigh_in_lines all authenticated" on weigh_in_lines for all to authenticated using (true) with check (true);
  end if;
end $$;

-- Single-tenant local-first store assumption, unchanged from 001:
-- one store, no per-tenant isolation yet. That is a later decision,
-- not this job.
