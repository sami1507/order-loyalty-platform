-- Row-level security. Client-facing reads run as app_client or app_staff with
-- the caller's identity in transaction-local settings ("claims"); the database
-- then decides which rows exist for that caller. Writes go through the server's
-- own transactions after explicit permission checks.

create function app_claim(p_name text) returns text
language sql stable
return nullif(current_setting('app.' || p_name, true), '');

create function app_claim_id(p_name text) returns bigint
language sql stable
return nullif(current_setting('app.' || p_name, true), '')::bigint;

create function app_branch_ids() returns bigint[]
language sql stable
return coalesce(string_to_array(nullif(current_setting('app.branch_ids', true), ''), ',')::bigint[], '{}');

-- The menu and the shop's public details are public by nature.
-- Stated explicitly rather than relying on the default grant to PUBLIC, which a
-- re-created schema (and some hosted setups) does not have.
grant usage on schema public to app_client, app_staff;

grant select on shops, branches, business_hours, hours_exceptions, hours_overrides, stations,
               categories, products, option_groups, options, product_option_groups
  to app_client, app_staff;
grant execute on function branch_intervals(bigint, date, date), branch_open_state(bigint, timestamptz)
  to app_client, app_staff;

-- Orders: a customer sees an order only by holding its tracking token (the
-- server resolves the token and passes the order id), or by owning it.
alter table orders enable row level security;
grant select on orders to app_client, app_staff;

create policy orders_client_read on orders for select to app_client using (
  id = app_claim_id('order_id')
  or (customer_id is not null and customer_id = app_claim_id('customer_id'))
  or (guest_id is not null and guest_id::text = app_claim('guest_id'))
);
create policy orders_staff_read on orders for select to app_staff using (
  branch_id = any (app_branch_ids())
);

-- Lines and history follow their order: the sub-select is itself filtered by
-- the policies above for the same caller.
alter table order_items enable row level security;
alter table order_events enable row level security;
grant select on order_items, order_events to app_client, app_staff;

create policy order_items_follow_order on order_items for select to app_client, app_staff using (
  exists (select 1 from orders o where o.id = order_items.order_id)
);
create policy order_events_follow_order on order_events for select to app_client, app_staff using (
  exists (select 1 from orders o where o.id = order_events.order_id)
);

-- A customer sees only their own profile, wallet and ledger. Staff get no
-- direct access: what they need (contact name and phone) is on the order.
alter table customers enable row level security;
alter table loyalty_accounts enable row level security;
alter table loyalty_ledger enable row level security;
grant select on customers, loyalty_accounts, loyalty_ledger to app_client;

create policy customers_self on customers for select to app_client using (id = app_claim_id('customer_id'));
create policy loyalty_accounts_self on loyalty_accounts for select to app_client using (
  customer_id = app_claim_id('customer_id')
);
create policy loyalty_ledger_self on loyalty_ledger for select to app_client using (
  customer_id = app_claim_id('customer_id')
);

-- Staff may read their own branch's audit trail.
alter table audit_log enable row level security;
grant select on audit_log to app_staff;
create policy audit_log_branch on audit_log for select to app_staff using (branch_id = any (app_branch_ids()));

-- No grants at all on users, sessions, one-time codes, memberships or coupons:
-- neither role can read them, with or without a policy.

-- The public "now serving" screen gets order codes and nothing else. It runs
-- with the owner's rights, so it is written to return exactly two columns.
create function display_board(p_branch bigint)
returns table (code text, status text, ready_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select o.code, o.status, o.ready_at
    from orders o
   where o.branch_id = p_branch
     and o.status in ('accepted', 'preparing', 'ready')
     and o.placed_at > now() - interval '12 hours'
   order by (o.status = 'ready') desc, o.placed_at
$$;
revoke all on function display_board(bigint) from public;
grant execute on function display_board(bigint) to app_client, app_staff;
