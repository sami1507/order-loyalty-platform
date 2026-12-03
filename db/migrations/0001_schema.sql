-- Core schema: shop → branches → menu → orders, plus people, loyalty and audit.
-- Conventions: bigint identity keys, timestamptz, money as integer minor units
-- (agorot) next to a currency code, text + CHECK for small vocabularies, and
-- an index on every foreign key. Requires PostgreSQL 16 or newer.

-- Restricted roles for row-level security (policies are in 0003). The app
-- connects as the schema owner and switches to one of these for client reads.
do $$
begin
  if not exists (select from pg_roles where rolname = 'app_client') then
    create role app_client nologin;
  end if;
  if not exists (select from pg_roles where rolname = 'app_staff') then
    create role app_staff nologin;
  end if;
end $$;
grant app_client, app_staff to current_user with set true, inherit false;

-- ---------------------------------------------------------------- shop -----

create table shops (
  id             bigint generated always as identity primary key,
  slug           text        not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name_ar        text        not null,
  name_en        text        not null,
  kind           text        not null default 'mixed'
                             check (kind in ('restaurant', 'cafe', 'drinks', 'mixed')),
  currency       char(3)     not null default 'ILS',
  timezone       text        not null default 'Asia/Jerusalem',
  default_locale text        not null default 'ar' check (default_locale in ('ar', 'en')),
  tagline_ar     text,
  tagline_en     text,
  is_demo        boolean     not null default false,
  created_at     timestamptz not null default now()
);

create table branches (
  id                   bigint generated always as identity primary key,
  shop_id              bigint      not null references shops (id) on delete restrict,
  slug                 text        not null check (slug ~ '^[a-z0-9-]{2,40}$'),
  name_ar              text        not null,
  name_en              text        not null,
  address_ar           text        not null,
  address_en           text        not null,
  latitude             numeric(9, 6) not null check (latitude between -90 and 90),
  longitude            numeric(9, 6) not null check (longitude between -180 and 180),
  phone                text,
  -- Shown next to the address so demo data is never mistaken for a real shop.
  is_demo_location     boolean     not null default false,
  -- "Open" and "taking orders" are different things: a busy shop can pause orders.
  accepting_orders     boolean     not null default true,
  paused_reason        text,
  paused_until         timestamptz,
  base_prep_min        integer     not null default 10 check (base_prep_min > 0),
  base_prep_max        integer     not null default 15 check (base_prep_max >= base_prep_min),
  -- Fees and tax are settings, never assumptions. Zero means "not configured".
  service_fee_minor    integer     not null default 0 check (service_fee_minor >= 0),
  tax_rate_bp          integer     not null default 0 check (tax_rate_bp between 0 and 10000),
  -- Loyalty rule: points per whole currency unit, and what a block of points is worth.
  loyalty_earn_per_unit integer    not null default 1 check (loyalty_earn_per_unit >= 0),
  loyalty_block_points integer     not null default 100 check (loyalty_block_points > 0),
  loyalty_block_value_minor integer not null default 500 check (loyalty_block_value_minor >= 0),
  cancel_policy_ar     text,
  cancel_policy_en     text,
  order_seq            bigint      not null default 1000,
  created_at           timestamptz not null default now(),
  unique (shop_id, slug)
);
create index branches_shop_id_idx on branches (shop_id);

-- Weekly schedule. weekday: 0 = Sunday … 6 = Saturday (PostgreSQL's `dow`).
-- closes <= opens means the interval runs past midnight into the next day.
create table business_hours (
  id        bigint generated always as identity primary key,
  branch_id bigint   not null references branches (id) on delete cascade,
  weekday   smallint not null check (weekday between 0 and 6),
  opens     time     not null,
  closes    time     not null,
  check (opens <> closes)
);
create index business_hours_branch_idx on business_hours (branch_id, weekday);

-- A dated exception replaces the weekly schedule for that local date.
create table hours_exceptions (
  id        bigint generated always as identity primary key,
  branch_id bigint  not null references branches (id) on delete cascade,
  on_date   date    not null,
  is_closed boolean not null default true,
  opens     time,
  closes    time,
  note      text,
  unique (branch_id, on_date),
  check (is_closed or (opens is not null and closes is not null and opens <> closes))
);

create table stations (
  id        bigint generated always as identity primary key,
  branch_id bigint  not null references branches (id) on delete cascade,
  code      text    not null check (code ~ '^[a-z]{2,16}$'),
  name_ar   text    not null,
  name_en   text    not null,
  -- How many items the station works on at the same time.
  capacity  integer not null default 2 check (capacity > 0),
  unique (branch_id, code)
);

-- ---------------------------------------------------------------- menu -----

create table categories (
  id         bigint generated always as identity primary key,
  shop_id    bigint  not null references shops (id) on delete cascade,
  slug       text    not null check (slug ~ '^[a-z0-9-]{2,40}$'),
  name_ar    text    not null,
  name_en    text    not null,
  sort       integer not null default 0,
  is_visible boolean not null default true,
  unique (shop_id, slug)
);

create table products (
  id            bigint generated always as identity primary key,
  shop_id       bigint      not null references shops (id) on delete cascade,
  category_id   bigint      not null references categories (id) on delete restrict,
  station_code  text        not null,
  slug          text        not null check (slug ~ '^[a-z0-9-]{2,60}$'),
  name_ar       text        not null,
  name_en       text        not null,
  desc_ar       text,
  desc_en       text,
  price_minor   integer     not null check (price_minor >= 0),
  image         text,
  is_available  boolean     not null default true,
  is_featured   boolean     not null default false,
  prep_minutes  integer     not null default 5 check (prep_minutes between 0 and 120),
  -- Entered by the shop. Left empty rather than guessed.
  ingredients_ar text,
  ingredients_en text,
  allergens_ar  text,
  allergens_en  text,
  max_per_order integer     check (max_per_order is null or max_per_order > 0),
  -- NULL = unlimited. A number is a real, decrementing stock that can never go negative.
  stock_qty     integer     check (stock_qty is null or stock_qty >= 0),
  sort          integer     not null default 0,
  updated_at    timestamptz not null default now(),
  unique (shop_id, slug)
);
create index products_category_idx on products (category_id, sort);

create table option_groups (
  id         bigint generated always as identity primary key,
  shop_id    bigint  not null references shops (id) on delete cascade,
  code       text    not null check (code ~ '^[a-z_]{2,30}$'),
  name_ar    text    not null,
  name_en    text    not null,
  min_select integer not null default 0 check (min_select >= 0),
  max_select integer not null default 1 check (max_select >= 1),
  check (max_select >= min_select),
  unique (shop_id, code)
);

create table options (
  id                bigint generated always as identity primary key,
  group_id          bigint  not null references option_groups (id) on delete cascade,
  name_ar           text    not null,
  name_en           text    not null,
  price_delta_minor integer not null default 0,
  is_available      boolean not null default true,
  is_default        boolean not null default false,
  sort              integer not null default 0
);
create index options_group_idx on options (group_id, sort);

create table product_option_groups (
  product_id bigint  not null references products (id) on delete cascade,
  group_id   bigint  not null references option_groups (id) on delete cascade,
  sort       integer not null default 0,
  primary key (product_id, group_id)
);
create index product_option_groups_group_idx on product_option_groups (group_id);

create table coupons (
  id                  bigint generated always as identity primary key,
  shop_id             bigint  not null references shops (id) on delete cascade,
  code                text    not null check (code ~ '^[A-Z0-9]{3,20}$'),
  kind                text    not null check (kind in ('percent', 'amount')),
  value               integer not null check (value > 0),
  min_subtotal_minor  integer not null default 0 check (min_subtotal_minor >= 0),
  max_uses            integer check (max_uses is null or max_uses > 0),
  used_count          integer not null default 0 check (used_count >= 0),
  starts_at           timestamptz,
  ends_at             timestamptz,
  is_active           boolean not null default true,
  unique (shop_id, code),
  check (kind <> 'percent' or value <= 100),
  check (max_uses is null or used_count <= max_uses)
);

-- -------------------------------------------------------------- people -----

-- Staff and developers. Customers are a separate table on purpose.
create table users (
  id            bigint generated always as identity primary key,
  email         text        not null,
  full_name     text        not null check (char_length(full_name) between 2 and 80),
  password_hash text        not null,
  is_developer  boolean     not null default false,
  is_active     boolean     not null default true,
  created_at    timestamptz not null default now()
);
create unique index users_email_lower_key on users (lower(email));

create table staff_memberships (
  user_id      bigint not null references users (id) on delete cascade,
  branch_id    bigint not null references branches (id) on delete cascade,
  role         text   not null check (role in ('owner', 'manager', 'cashier', 'prep')),
  -- For prep staff: the station they work at.
  station_code text,
  primary key (user_id, branch_id)
);
create index staff_memberships_branch_idx on staff_memberships (branch_id);

create table staff_sessions (
  id         bigint generated always as identity primary key,
  user_id    bigint      not null references users (id) on delete cascade,
  token_hash text        not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index staff_sessions_user_idx on staff_sessions (user_id);

create table customers (
  id          bigint generated always as identity primary key,
  shop_id     bigint      not null references shops (id) on delete cascade,
  phone       text        not null check (phone ~ '^\+[0-9]{8,15}$'),
  name        text        not null check (char_length(name) between 1 and 60),
  verified_at timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  unique (shop_id, phone)
);

create table customer_sessions (
  id          bigint generated always as identity primary key,
  customer_id bigint      not null references customers (id) on delete cascade,
  token_hash  text        not null unique,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index customer_sessions_customer_idx on customer_sessions (customer_id);

-- One-time codes that prove a phone number belongs to the person typing it.
create table otp_codes (
  id          bigint generated always as identity primary key,
  shop_id     bigint      not null references shops (id) on delete cascade,
  phone       text        not null,
  code_hash   text        not null,
  attempts    integer     not null default 0,
  expires_at  timestamptz not null,
  consumed_at timestamptz,
  created_at  timestamptz not null default now()
);
create index otp_codes_phone_idx on otp_codes (shop_id, phone, created_at desc);

-- ------------------------------------------------------------- loyalty -----

create table loyalty_accounts (
  customer_id bigint  primary key references customers (id) on delete cascade,
  -- Points the customer owns, and the part of them held by unfinished orders.
  balance     integer not null default 0 check (balance >= 0),
  reserved    integer not null default 0 check (reserved >= 0),
  check (reserved <= balance)
);

-- Append-only explanation of every change to a balance.
create table loyalty_ledger (
  id          bigint generated always as identity primary key,
  customer_id bigint      not null references customers (id) on delete cascade,
  order_id    bigint,
  kind        text        not null
              check (kind in ('earn', 'reserve', 'commit', 'release', 'reverse_earn', 'adjust')),
  points      integer     not null,
  note        text,
  created_by  bigint      references users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index loyalty_ledger_customer_idx on loyalty_ledger (customer_id, created_at desc);
create index loyalty_ledger_created_by_idx on loyalty_ledger (created_by) where created_by is not null;
-- The guarantee behind "points are granted once": one row of each kind per order.
create unique index loyalty_ledger_once_per_order on loyalty_ledger (order_id, kind)
  where order_id is not null;

-- -------------------------------------------------------------- orders -----

create table orders (
  id                  bigint generated always as identity primary key,
  branch_id           bigint      not null references branches (id) on delete restrict,
  number              bigint      not null,
  -- What people say out loud: "1042", or "TEST-1042" in the sandbox.
  code                text        not null,
  -- Only a digest of the secret tracking token is stored. The token is derived
  -- from the client's idempotency key and this salt, so a retried request gets
  -- the same link back without the server ever storing the token itself.
  tracking_token_hash text        not null unique,
  token_salt          text        not null,
  pickup_code         text        not null check (pickup_code ~ '^[0-9]{4}$'),
  customer_id         bigint      references customers (id) on delete set null,
  guest_id            uuid,
  contact_name        text        not null check (char_length(contact_name) between 1 and 60),
  contact_phone       text        not null check (contact_phone ~ '^\+?[0-9]{7,15}$'),
  locale              text        not null default 'ar' check (locale in ('ar', 'en')),
  status              text        not null default 'pending'
                      check (status in ('pending', 'accepted', 'preparing', 'ready',
                                        'completed', 'rejected', 'cancelled')),
  -- Payment is tracked separately from preparation.
  payment_method      text        not null default 'cash_on_pickup'
                      check (payment_method in ('cash_on_pickup')),
  payment_status      text        not null default 'unpaid'
                      check (payment_status in ('unpaid', 'paid', 'refunded')),
  paid_at             timestamptz,
  paid_confirmed_by   bigint      references users (id) on delete set null,
  currency            char(3)     not null,
  subtotal_minor      integer     not null check (subtotal_minor >= 0),
  coupon_id           bigint      references coupons (id) on delete set null,
  coupon_code         text,
  coupon_discount_minor integer   not null default 0 check (coupon_discount_minor >= 0),
  redeemed_points     integer     not null default 0 check (redeemed_points >= 0),
  points_discount_minor integer   not null default 0 check (points_discount_minor >= 0),
  fee_minor           integer     not null default 0 check (fee_minor >= 0),
  tax_minor           integer     not null default 0 check (tax_minor >= 0),
  total_minor         integer     not null check (total_minor >= 0),
  note                text        check (note is null or char_length(note) <= 500),
  -- First estimate, in minutes from acceptance; explained in eta_basis.
  eta_min_minutes     integer     not null check (eta_min_minutes > 0),
  eta_max_minutes     integer     not null check (eta_max_minutes >= eta_min_minutes),
  eta_basis           jsonb       not null default '{}'::jsonb,
  -- Promised window once the shop accepts: absolute instants.
  eta_from            timestamptz,
  eta_to              timestamptz,
  placed_at           timestamptz not null default now(),
  accepted_at         timestamptz,
  preparing_at        timestamptz,
  ready_at            timestamptz,
  closed_at           timestamptz,
  closed_reason       text,
  arrived_at          timestamptz,
  points_awarded      integer,
  -- Digest of the key the client generated for this checkout attempt.
  idempotency_key     text        not null check (char_length(idempotency_key) = 64),
  unique (branch_id, number),
  unique (branch_id, idempotency_key),
  check (coupon_discount_minor + points_discount_minor <= subtotal_minor),
  check ((payment_status = 'unpaid') = (paid_at is null)),
  check (status not in ('completed', 'rejected', 'cancelled') or closed_at is not null),
  check (status not in ('rejected', 'cancelled') or closed_reason is not null)
);
create index orders_branch_status_idx on orders (branch_id, status, placed_at);
create index orders_customer_idx on orders (customer_id, placed_at desc) where customer_id is not null;
create index orders_guest_idx on orders (guest_id, placed_at desc) where guest_id is not null;
create index orders_coupon_idx on orders (coupon_id) where coupon_id is not null;
create index orders_paid_by_idx on orders (paid_confirmed_by) where paid_confirmed_by is not null;
alter table loyalty_ledger
  add constraint loyalty_ledger_order_fk foreign key (order_id) references orders (id) on delete set null;

-- Each line is a snapshot: renaming or repricing a product later never touches it.
create table order_items (
  id               bigint generated always as identity primary key,
  order_id         bigint  not null references orders (id) on delete cascade,
  product_id       bigint  references products (id) on delete set null,
  station_code     text    not null,
  name_ar          text    not null,
  name_en          text    not null,
  base_price_minor integer not null check (base_price_minor >= 0),
  unit_price_minor integer not null check (unit_price_minor >= 0),
  qty              integer not null check (qty between 1 and 50),
  line_total_minor integer not null check (line_total_minor >= 0),
  -- [{ groupAr, groupEn, nameAr, nameEn, priceDeltaMinor }]
  options          jsonb   not null default '[]'::jsonb,
  -- The exact choices, kept so "order again" can rebuild the cart and re-validate it.
  option_ids       bigint[] not null default '{}',
  note             text    check (note is null or char_length(note) <= 200),
  prep_minutes     integer not null default 0,
  ready_at         timestamptz,
  check (line_total_minor = unit_price_minor * qty)
);
create index order_items_order_idx on order_items (order_id);
create index order_items_product_idx on order_items (product_id) where product_id is not null;

-- Everything that happened to an order, in order.
create table order_events (
  id         bigint generated always as identity primary key,
  order_id   bigint      not null references orders (id) on delete cascade,
  kind       text        not null,
  actor_type text        not null check (actor_type in ('customer', 'staff', 'system')),
  actor_id   bigint,
  note       text,
  meta       jsonb       not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index order_events_order_idx on order_events (order_id, created_at);

-- Who changed what, with the reason and the values before and after.
create table audit_log (
  id         bigint generated always as identity primary key,
  branch_id  bigint      references branches (id) on delete set null,
  user_id    bigint      references users (id) on delete set null,
  action     text        not null,
  entity     text        not null,
  entity_id  bigint,
  reason     text,
  before     jsonb,
  after      jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_branch_idx on audit_log (branch_id, created_at desc);
create index audit_log_user_idx on audit_log (user_id) where user_id is not null;

-- A manager can force the shop open or closed for a while; it is always logged.
create table hours_overrides (
  id           bigint generated always as identity primary key,
  branch_id    bigint      not null references branches (id) on delete cascade,
  mode         text        not null check (mode in ('open', 'closed')),
  starts_at    timestamptz not null default now(),
  until        timestamptz not null,
  reason       text        not null check (char_length(reason) between 3 and 200),
  created_by   bigint      references users (id) on delete set null,
  cancelled_at timestamptz,
  check (until > starts_at)
);
create index hours_overrides_branch_idx on hours_overrides (branch_id, until desc);
create index hours_overrides_created_by_idx on hours_overrides (created_by) where created_by is not null;
