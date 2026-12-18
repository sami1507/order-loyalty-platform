-- An opt-in belongs to one order, never to a whole customer history.
-- Only the trusted API and worker use this table. No client or staff read policy.
create table ready_push (
  id bigint generated always as identity primary key,
  order_id bigint not null references orders(id) on delete cascade,
  endpoint text not null check (octet_length(endpoint) <= 1800),
  p256dh text not null,
  auth text not null,
  locale text not null check (locale in ('ar','en')),
  expires_at timestamptz not null default now() + interval '24 hours',
  next_attempt timestamptz not null default now(),
  attempts smallint not null default 0,
  unique(order_id, endpoint)
);
alter table ready_push enable row level security;
revoke all on ready_push from public, app_client, app_staff;
create index ready_push_due on ready_push(next_attempt);
