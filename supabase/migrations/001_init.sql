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
