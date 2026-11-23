-- West Slope Farm & Ranch Delta — order board + scale capture
-- Migration 001: initial schema.
-- STATUS: backend-ready, NOT backend-live. No Supabase project exists yet.
-- When the project exists, run this against it, then swap lib/data.ts
-- from the in-memory mock store to Supabase queries. No screen code changes.
-- All feed names and prices are PLACEHOLDERS — no real price list exists yet.

create table if not exists feeds (
  feed_number integer primary key,
  feed_name text not null,
  price_per_lb numeric(10, 4) not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  customer_number integer not null,
  customer_name text not null default '',
  status text not null default 'incoming'
    check (status in ('incoming', 'weighing', 'ready', 'done')),
  delivery boolean not null default false,
  scheduled boolean not null default false,
  show_at timestamptz,
  acknowledged boolean not null default false,
  created_at timestamptz not null default now(),
  done_at timestamptz
);

create table if not exists order_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references orders (id) on delete cascade,
  feed_number integer not null references feeds (feed_number),
  qty_lb numeric(10, 2) not null,
  price_per_lb numeric(10, 4) not null default 0
);

create table if not exists captures (
  id uuid primary key default gen_random_uuid(),
  customer_number integer not null,
  feed_number integer not null references feeds (feed_number),
  tare_lb numeric(10, 2),
  full_weight_lb numeric(10, 2) not null,
  net_lb numeric(10, 2) not null,
  -- Net = Full Weight - Last Weight. Last Weight is the tare for the first
  -- barrel, then the last Full Weight. See the terminology sheet.
  created_at timestamptz not null default now()
);

create table if not exists last_weights (
  customer_number integer primary key,
  last_weight_lb numeric(10, 2) not null,
  updated_at timestamptz not null default now()
);

create table if not exists settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

create index if not exists orders_status_idx on orders (status, created_at);
create index if not exists orders_customer_idx on orders (customer_number, created_at);
create index if not exists captures_customer_idx on captures (customer_number, created_at);

-- Placeholder feed list (same as lib/data.ts). Replace with the real list.
insert into feeds (feed_number, feed_name, price_per_lb) values
  (7, 'Cracked Corn', 0.32),
  (8, 'Barley', 0.28),
  (9, 'Layer Pellets', 0.41),
  (10, 'Sweet Feed', 0.36),
  (11, 'Alfalfa Pellets', 0.30)
on conflict (feed_number) do nothing;

-- Tuesday delivery show time, default 8:00 AM (changeable in Settings).
insert into settings (key, value) values
  ('tuesday_show_time', '8:00 AM'),
  ('device_role_default', 'front')
on conflict (key) do nothing;

-- Single-tenant local-first store assumption: one store, no per-tenant
-- isolation yet. That is a later decision, not this job.

-- Grants
grant select on feeds to anon;
grant select, insert, update, delete on feeds to authenticated;
grant all on feeds to service_role;

grant select on orders to anon;
grant select, insert, update, delete on orders to authenticated;
grant all on orders to service_role;

grant select on order_lines to anon;
grant select, insert, update, delete on order_lines to authenticated;
grant all on order_lines to service_role;

grant select on captures to anon;
grant select, insert, update, delete on captures to authenticated;
grant all on captures to service_role;

grant select on last_weights to anon;
grant select, insert, update, delete on last_weights to authenticated;
grant all on last_weights to service_role;

grant select on settings to anon;
grant select, insert, update, delete on settings to authenticated;
grant all on settings to service_role;

-- Row Level Security
alter table feeds enable row level security;
alter table orders enable row level security;
alter table order_lines enable row level security;
alter table captures enable row level security;
alter table last_weights enable row level security;
alter table settings enable row level security;

-- Policies: single-tenant local-first store, no per-tenant isolation yet
create policy "feeds select anon" on feeds for select to anon using (true);
create policy "feeds all authenticated" on feeds for all to authenticated using (true) with check (true);
create policy "orders select anon" on orders for select to anon using (true);
create policy "orders all authenticated" on orders for all to authenticated using (true) with check (true);
create policy "order_lines select anon" on order_lines for select to anon using (true);
create policy "order_lines all authenticated" on order_lines for all to authenticated using (true) with check (true);
create policy "captures select anon" on captures for select to anon using (true);
create policy "captures all authenticated" on captures for all to authenticated using (true) with check (true);
create policy "last_weights select anon" on last_weights for select to anon using (true);
create policy "last_weights all authenticated" on last_weights for all to authenticated using (true) with check (true);
create policy "settings select anon" on settings for select to anon using (true);
create policy "settings all authenticated" on settings for all to authenticated using (true) with check (true);
