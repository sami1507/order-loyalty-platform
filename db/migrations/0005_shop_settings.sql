-- Shop settings for the manager and the owner: coupons, weekly hours, dated exceptions.
--
-- Coupons become editable, so they get the same `version` guard as the menu rows:
-- a save names the version it was looking at and is refused if the row moved on.
-- Using a coupon (used_count) does not change the version — the editor never
-- writes that column, so a sale must not block an edit.
--
-- To undo this migration by hand:
--   alter table coupons drop constraint coupons_window_check, drop column version;
--   delete from schema_migrations where version = '0005_shop_settings.sql';

alter table coupons
  add column version integer not null default 1 check (version > 0),
  add constraint coupons_window_check check (starts_at is null or ends_at is null or ends_at > starts_at);
