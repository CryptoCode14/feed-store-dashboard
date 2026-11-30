-- West Slope Farm & Ranch Delta — order board + scale capture
-- Migration 003: live-board sync (§116).
--
-- 001 is immutable; 002 stays untouched. 003 is idempotent like 002:
-- every step is guarded, so re-running it changes nothing.
--
-- 1. `updated_at` on the rows the sync layer merges by
--    last-writer-wins (orders, order_lines, captures). Every sync
--    upsert stamps it from the client clock; the pull compares it
--    against the local record's stamp and never clobbers a newer
--    local record with a stale remote one.
-- 2. The sync tables join the `supabase_realtime` publication, which
--    ships EMPTY (verified live 2026-11-29: pg_publication_tables
--    returns zero rows). Without this, postgres_changes never fires
--    and the board can only pull, never push.
-- 3. An index on orders(updated_at) for the pull's merge ordering.
--
-- Tables added to the publication: orders, order_lines, captures,
-- last_weights, feeds, settings, customers, sales, sale_lines,
-- weigh_ins, weigh_in_lines — every table the app syncs or pulls.
-- last_weights / settings ride along so a later sync step can use
-- them without a second migration; nothing subscribes to them in v1.

alter table orders add column if not exists updated_at timestamptz not null default now();
alter table order_lines add column if not exists updated_at timestamptz not null default now();
alter table captures add column if not exists updated_at timestamptz not null default now();

create index if not exists orders_updated_at_idx on orders (updated_at);

do $$
declare
  t text;
begin
  foreach t in array array[
    'orders', 'order_lines', 'captures', 'last_weights', 'feeds',
    'settings', 'customers', 'sales', 'sale_lines', 'weigh_ins',
    'weigh_in_lines'
  ] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
