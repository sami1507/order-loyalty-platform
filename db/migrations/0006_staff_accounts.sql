-- Staff accounts managed from the app.
--
--   must_change_password  set when an owner or manager creates an account or resets a
--                         password: the person signs in with a one-time temporary
--                         password and must choose their own before doing anything else.
--   version               the same edit guard as menu rows and coupons.
--
-- To undo this migration by hand:
--   alter table users drop column must_change_password, drop column version;
--   delete from schema_migrations where version = '0006_staff_accounts.sql';

alter table users
  add column must_change_password boolean not null default false,
  add column version integer not null default 1 check (version > 0);
