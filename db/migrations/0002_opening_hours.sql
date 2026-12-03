-- Opening hours, computed by the database from server time and the shop's time
-- zone. Local wall-clock times are converted with AT TIME ZONE, so windows that
-- run past midnight and daylight-saving changes come out right.

-- Every scheduled opening interval that starts on a local date in [p_from, p_to].
-- A dated exception replaces the weekly schedule for its date.
create function branch_intervals(p_branch bigint, p_from date, p_to date)
returns table (opens_at timestamptz, closes_at timestamptz)
language sql
stable
as $$
  with tz as (
    select s.timezone as tz from branches b join shops s on s.id = b.shop_id where b.id = p_branch
  ),
  days as (
    select d::date as d from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d
  )
  select (days.d + h.opens) at time zone tz.tz,
         ((case when h.closes <= h.opens then days.d + 1 else days.d end) + h.closes) at time zone tz.tz
    from days
    cross join tz
    join business_hours h on h.branch_id = p_branch and h.weekday = extract(dow from days.d)
   where not exists (
     select 1 from hours_exceptions e where e.branch_id = p_branch and e.on_date = days.d)
  union all
  select (e.on_date + e.opens) at time zone tz.tz,
         ((case when e.closes <= e.opens then e.on_date + 1 else e.on_date end) + e.closes) at time zone tz.tz
    from hours_exceptions e
    cross join tz
   where e.branch_id = p_branch and e.on_date between p_from and p_to and not e.is_closed
$$;

-- Is the branch open at p_at, why, and when does that change next?
-- source: 'schedule' or 'override' (a manager forced it open or closed).
create function branch_open_state(p_branch bigint, p_at timestamptz default now())
returns table (is_open boolean, source text, closes_at timestamptz, opens_at timestamptz)
language plpgsql
stable
as $$
declare
  v_tz    text;
  v_today date;
  v_ov    hours_overrides%rowtype;
  v_cur   record;
begin
  select s.timezone into v_tz
    from branches b join shops s on s.id = b.shop_id where b.id = p_branch;
  if v_tz is null then
    raise exception 'unknown branch %', p_branch;
  end if;
  v_today := (p_at at time zone v_tz)::date;

  select * into v_ov
    from hours_overrides o
   where o.branch_id = p_branch and o.cancelled_at is null
     and o.starts_at <= p_at and o.until > p_at
   order by o.id desc
   limit 1;

  if found and v_ov.mode = 'open' then
    -- If the schedule is open when the override runs out, the shop simply stays
    -- open: report the scheduled closing time, not the end of the override.
    return query
      select true, 'override'::text,
             coalesce(
               (select max(i.closes_at)
                  from branch_intervals(p_branch, v_today - 1, v_today + 2) i
                 where i.opens_at <= v_ov.until and i.closes_at > v_ov.until),
               v_ov.until),
             null::timestamptz;
    return;
  end if;

  if found and v_ov.mode = 'closed' then
    -- Reopens when the override ends if the schedule is open then, else at the next opening.
    return query
      select false, 'override'::text, null::timestamptz,
             coalesce(
               (select v_ov.until
                  from branch_intervals(p_branch, v_today - 1, v_today + 8) i
                 where i.opens_at <= v_ov.until and i.closes_at > v_ov.until
                 limit 1),
               (select min(i.opens_at)
                  from branch_intervals(p_branch, v_today - 1, v_today + 8) i
                 where i.opens_at > v_ov.until));
    return;
  end if;

  -- Yesterday's interval may still be running after midnight.
  select i.opens_at, i.closes_at into v_cur
    from branch_intervals(p_branch, v_today - 1, v_today + 1) i
   where i.opens_at <= p_at and i.closes_at > p_at
   order by i.closes_at desc
   limit 1;
  if found then
    return query select true, 'schedule'::text, v_cur.closes_at, null::timestamptz;
    return;
  end if;

  return query
    select false, 'schedule'::text, null::timestamptz,
           (select min(i.opens_at)
              from branch_intervals(p_branch, v_today, v_today + 8) i
             where i.opens_at > p_at);
end $$;
