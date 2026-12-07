-- Menu management for the manager and the owner.
--
-- `version` lets two screens edit the same row without one silently overwriting
-- the other: a save names the version it was looking at and is refused if the
-- row has moved on since.
--
-- Products are archived, never deleted. Past orders do not depend on the product
-- row (order_items is a snapshot of names, prices and options), but archiving
-- also keeps the daily reports and "order again" honest.
--
-- To undo this migration by hand:
--   drop index products_live_idx;
--   alter table products drop column version, drop column archived_at;
--   alter table options drop column version;
--   alter table categories drop column version;
--   delete from schema_migrations where version = '0004_menu_management.sql';

alter table products
  add column version integer not null default 1 check (version > 0),
  add column archived_at timestamptz;

alter table options
  add column version integer not null default 1 check (version > 0);

alter table categories
  add column version integer not null default 1 check (version > 0);

create index products_live_idx on products (shop_id, category_id) where archived_at is null;
