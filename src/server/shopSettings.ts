import { createHash } from 'node:crypto';
import { one, pool, query, tx, type Db } from './db';
import { AppError, badRequest, conflict, notFound } from './errors';
import { audit, requireLead } from './manage';
import type { StaffCtx } from './orders';
import { branchById, openState } from './shop';

// Settings the manager and the owner change without a developer:
// discount codes, the weekly opening hours, and dated exceptions.
//
// The same three rules as the menu editor:
//   1. the server decides who may edit and what is valid;
//   2. a save says what it was looking at, and newer data is not overwritten;
//   3. every change goes to the audit log with the values before and after.

export interface CouponInput {
  /** Absent: create. */
  id?: number;
  /** The version the form was showing. Required with `id`. */
  version?: number;
  code: string;
  kind: 'percent' | 'amount';
  /** Percent (1–100) or an amount in minor units. */
  value: number;
  minSubtotalMinor: number;
  maxUses: number | null;
  /** First and last day the code works, as dates in the shop's time zone. */
  startsOn: string | null;
  endsOn: string | null;
  isActive: boolean;
}
/** Wall-clock times, 'HH:MM'. `closes` at or before `opens` means the night runs into the next day. */
export interface Interval {
  opens: string;
  closes: string;
}
export interface WeekInput {
  /** What the editor was looking at; see `weekSignature`. */
  signature: string;
  /** Index 0 is Sunday. An empty list is a closed day. */
  days: Interval[][];
}
export interface ExceptionInput {
  date: string;
  isClosed: boolean;
  opens: string | null;
  closes: string | null;
  note: string | null;
}

// ---------------------------------------------------------------- coupons ---

interface CouponRow {
  id: number;
  code: string;
  kind: 'percent' | 'amount';
  value: number;
  min_subtotal_minor: number;
  max_uses: number | null;
  used_count: number;
  starts_on: string | null;
  ends_on: string | null;
  is_active: boolean;
  version: number;
}
// Stored as instants; edited as whole days in the shop's time zone ($TZ is always parameter 1).
const COUPON_COLUMNS = `id, code, kind, value, min_subtotal_minor, max_uses, used_count, is_active, version,
  to_char(starts_at at time zone $1, 'YYYY-MM-DD') as starts_on,
  to_char((ends_at at time zone $1) - interval '1 second', 'YYYY-MM-DD') as ends_on`;

const couponView = (c: CouponRow) => ({
  id: c.id,
  code: c.code,
  kind: c.kind,
  value: c.value,
  minSubtotalMinor: c.min_subtotal_minor,
  maxUses: c.max_uses,
  usedCount: c.used_count,
  startsOn: c.starts_on,
  endsOn: c.ends_on,
  isActive: c.is_active,
  version: c.version,
});
export type AdminCoupon = ReturnType<typeof couponView>;

export async function saveCoupon(staff: StaffCtx, input: CouponInput): Promise<{ id: number }> {
  requireLead(staff);
  if (input.kind === 'percent' && input.value > 100) {
    throw badRequest('coupon_percent', 'A percentage cannot be more than 100.');
  }
  if (input.startsOn && input.endsOn && input.endsOn < input.startsOn) {
    throw badRequest('coupon_window', 'The last day cannot be before the first day.');
  }
  return tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const tz = branch.timezone;
    const values = [
      input.kind,
      input.value,
      input.minSubtotalMinor,
      input.maxUses,
      input.startsOn,
      input.endsOn,
      input.isActive,
    ];
    // A day in the shop's zone → the instant it starts / the instant the following day starts.
    const window = `starts_at = ($6::date)::timestamp at time zone $1, ends_at = ($7::date + 1)::timestamp at time zone $1`;

    if (input.id === undefined) {
      const taken = await one(
        'select 1 from coupons where shop_id = $1 and code = $2',
        [branch.shop_id, input.code],
        db,
      );
      if (taken) throw conflict('coupon_exists', 'There is already a coupon with this code.');
      const created = await one<CouponRow>(
        `insert into coupons (shop_id, code, kind, value, min_subtotal_minor, max_uses, starts_at, ends_at, is_active)
         values ($9, $10, $2, $3, $4, $5, ($6::date)::timestamp at time zone $1,
                 ($7::date + 1)::timestamp at time zone $1, $8)
         returning ${COUPON_COLUMNS}`,
        [tz, ...values, branch.shop_id, input.code],
        db,
      );
      await audit(db, staff, 'coupon.create', 'coupon', created!.id, null, null, couponView(created!));
      return { id: created!.id };
    }

    const before = await one<CouponRow>(
      `select ${COUPON_COLUMNS} from coupons where id = $2 and shop_id = $3 for update`,
      [tz, input.id, branch.shop_id],
      db,
    );
    if (!before) throw notFound('Coupon');
    if (before.version !== input.version) {
      throw conflict('stale_settings', 'This coupon was changed on another screen.', {
        coupon: couponView(before),
      });
    }
    // The code is what customers were given and what past orders recorded; it stays.
    if (before.code !== input.code) {
      throw badRequest('coupon_code_fixed', 'A coupon code cannot be changed once it exists.');
    }
    if (input.maxUses !== null && input.maxUses < before.used_count) {
      throw badRequest('coupon_max_below_used', 'The limit cannot be lower than the uses so far.', {
        used: before.used_count,
      });
    }
    const after = await one<CouponRow>(
      `update coupons
          set kind = $2, value = $3, min_subtotal_minor = $4, max_uses = $5, ${window}, is_active = $8,
              version = version + 1
        where id = $9
        returning ${COUPON_COLUMNS}`,
      [tz, ...values, input.id],
      db,
    );
    await audit(db, staff, 'coupon.update', 'coupon', input.id, null, couponView(before), couponView(after!));
    return { id: input.id };
  });
}

// ----------------------------------------------------------- weekly hours ---

const WEEK_MINUTES = 7 * 1440;
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

async function weekDays(db: Db, branchId: number): Promise<Interval[][]> {
  const rows = await query<{ weekday: number; opens: string; closes: string }>(
    `select weekday, to_char(opens, 'HH24:MI') as opens, to_char(closes, 'HH24:MI') as closes
       from business_hours where branch_id = $1 order by weekday, opens`,
    [branchId],
    db,
  );
  const days: Interval[][] = Array.from({ length: 7 }, () => []);
  for (const r of rows) days[r.weekday]!.push({ opens: r.opens, closes: r.closes });
  return days;
}

/** A fingerprint of the weekly schedule; a save must quote the one it was editing. */
export const weekSignature = (days: Interval[][]) =>
  createHash('sha256').update(JSON.stringify(days)).digest('hex').slice(0, 16);

/**
 * Two opening periods may touch but not overlap — also across midnight, and
 * from Saturday night into Sunday. Each period is laid on a 7-day circle.
 */
function findOverlap(days: Interval[][]): number | null {
  const spans = days
    .flatMap((list, weekday) =>
      list.map(({ opens, closes }) => {
        const start = weekday * 1440 + minutes(opens);
        const length = (minutes(closes) - minutes(opens) + 1440) % 1440;
        return { weekday, start, end: start + length };
      }),
    )
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < spans.length && spans.length > 1; i++) {
    const next = spans[(i + 1) % spans.length]!;
    const nextStart = i + 1 < spans.length ? next.start : next.start + WEEK_MINUTES;
    if (spans[i]!.end > nextStart) return spans[i]!.weekday;
  }
  return null;
}

const shopPing = (db: Db, branchId: number) =>
  db.query(`select pg_notify('order_events', $1)`, [JSON.stringify({ b: branchId, o: 0, k: 'shop' })]);

export async function saveWeek(staff: StaffCtx, input: WeekInput): Promise<void> {
  requireLead(staff);
  if (input.days.length !== 7) throw badRequest('hours_shape', 'A week has seven days.');
  for (const [weekday, list] of input.days.entries()) {
    if (list.some((i) => i.opens === i.closes)) {
      throw badRequest('hours_empty_period', 'Opening and closing time cannot be the same.', { weekday });
    }
  }
  const clash = findOverlap(input.days);
  if (clash !== null) {
    throw badRequest('hours_overlap', 'Two opening periods overlap.', { weekday: clash });
  }
  await tx(async (db) => {
    // The branch row is the lock: two people saving the schedule take turns.
    await branchById(staff.branchId, db, true);
    const before = await weekDays(db, staff.branchId);
    if (weekSignature(before) !== input.signature) {
      throw conflict('stale_settings', 'The opening hours were changed on another screen.');
    }
    await db.query('delete from business_hours where branch_id = $1', [staff.branchId]);
    for (const [weekday, list] of input.days.entries()) {
      for (const interval of list) {
        await db.query(
          'insert into business_hours (branch_id, weekday, opens, closes) values ($1, $2, $3, $4)',
          [staff.branchId, weekday, interval.opens, interval.closes],
        );
      }
    }
    await audit(db, staff, 'hours.weekly', 'branch', staff.branchId, null, before, input.days);
    await shopPing(db, staff.branchId);
  });
}

// ------------------------------------------------------- dated exceptions ---

interface ExceptionRow {
  date: string;
  is_closed: boolean;
  opens: string | null;
  closes: string | null;
  note: string | null;
}
const EXCEPTION_COLUMNS = `to_char(on_date, 'YYYY-MM-DD') as date, is_closed,
  to_char(opens, 'HH24:MI') as opens, to_char(closes, 'HH24:MI') as closes, note`;
const exceptionView = (e: ExceptionRow) => ({
  date: e.date,
  isClosed: e.is_closed,
  opens: e.opens,
  closes: e.closes,
  note: e.note,
});

async function shopToday(db: Db, timeZone: string): Promise<string> {
  const row = await one<{ today: string }>(
    `select to_char((now() at time zone $1)::date, 'YYYY-MM-DD') as today`,
    [timeZone],
    db,
  );
  return row!.today;
}

/** A holiday, or special hours, for one date. It replaces the weekly schedule for that date. */
export async function saveException(staff: StaffCtx, input: ExceptionInput): Promise<void> {
  requireLead(staff);
  if (!input.isClosed && (!input.opens || !input.closes || input.opens === input.closes)) {
    throw badRequest('exception_times', 'Special hours need an opening and a different closing time.');
  }
  // Catches 30 February and the like, which the pattern check lets through.
  const parsed = new Date(`${input.date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== input.date) {
    throw badRequest('exception_date', 'That is not a calendar date.');
  }
  await tx(async (db) => {
    const branch = await branchById(staff.branchId, db, true);
    // Yesterday's hours cannot be changed after the fact; the reports rely on them.
    if (input.date < (await shopToday(db, branch.timezone))) {
      throw badRequest('exception_past', 'That date has already passed.');
    }
    const before = await one<ExceptionRow>(
      `select ${EXCEPTION_COLUMNS} from hours_exceptions where branch_id = $1 and on_date = $2`,
      [staff.branchId, input.date],
      db,
    );
    const after = await one<ExceptionRow>(
      `insert into hours_exceptions (branch_id, on_date, is_closed, opens, closes, note)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (branch_id, on_date) do update
         set is_closed = excluded.is_closed, opens = excluded.opens, closes = excluded.closes, note = excluded.note
       returning ${EXCEPTION_COLUMNS}`,
      [
        staff.branchId,
        input.date,
        input.isClosed,
        input.isClosed ? null : input.opens,
        input.isClosed ? null : input.closes,
        input.note,
      ],
      db,
    );
    await audit(
      db,
      staff,
      'hours.exception',
      'branch',
      staff.branchId,
      input.note,
      before ? exceptionView(before) : null,
      exceptionView(after!),
    );
    await shopPing(db, staff.branchId);
  });
}

export async function deleteException(staff: StaffCtx, date: string): Promise<void> {
  requireLead(staff);
  await tx(async (db) => {
    const removed = await one<ExceptionRow>(
      `delete from hours_exceptions where branch_id = $1 and on_date = $2 returning ${EXCEPTION_COLUMNS}`,
      [staff.branchId, date],
      db,
    );
    if (!removed) throw notFound('Exception');
    await audit(
      db,
      staff,
      'hours.exception_removed',
      'branch',
      staff.branchId,
      null,
      exceptionView(removed),
      null,
    );
    await shopPing(db, staff.branchId);
  });
}

// ------------------------------------------------------------------ read ---

/** Everything the settings screen shows, including what the next seven days really look like. */
export async function shopSettings(staff: StaffCtx) {
  requireLead(staff);
  const branch = await branchById(staff.branchId);
  const tz = branch.timezone;
  const coupons = await query<CouponRow>(
    `select ${COUPON_COLUMNS} from coupons where shop_id = $2 order by is_active desc, code`,
    [tz, branch.shop_id],
  );
  const days = await weekDays(pool, staff.branchId);
  const exceptions = await query<ExceptionRow>(
    `select ${EXCEPTION_COLUMNS} from hours_exceptions
      where branch_id = $1 and on_date >= (now() at time zone $2)::date order by on_date`,
    [staff.branchId, tz],
  );
  // Computed by the same function the server uses to accept or refuse an order,
  // so the preview cannot disagree with what customers will meet.
  const preview = await query<{
    date: string;
    weekday: number;
    exception: boolean;
    intervals: { opens: string; closes: string; nextDay: boolean }[];
  }>(
    `select to_char(d.on_date, 'YYYY-MM-DD') as date, extract(dow from d.on_date)::int as weekday,
            exists (select 1 from hours_exceptions e where e.branch_id = $1 and e.on_date = d.on_date) as exception,
            coalesce((select json_agg(json_build_object(
                               'opens', to_char(i.opens_at at time zone $2, 'HH24:MI'),
                               'closes', to_char(i.closes_at at time zone $2, 'HH24:MI'),
                               'nextDay', (i.closes_at at time zone $2)::date > d.on_date) order by i.opens_at)
                        from branch_intervals($1, d.on_date, d.on_date) i), '[]') as intervals
       from (select (now() at time zone $2)::date + n as on_date from generate_series(0, 6) n) d
      order by d.on_date`,
    [staff.branchId, tz],
  );
  return {
    timeZone: tz,
    today: await shopToday(pool, tz),
    open: await openState(branch),
    coupons: coupons.map(couponView),
    week: { signature: weekSignature(days), days },
    exceptions: exceptions.map(exceptionView),
    preview,
  };
}
export type ShopSettings = Awaited<ReturnType<typeof shopSettings>>;

/** Maps a database uniqueness error from a rare double submit to the same answer as the explicit check. */
export function asSettingsError(err: unknown): unknown {
  if (err instanceof AppError) return err;
  if ((err as { code?: string }).code === '23505')
    return conflict('coupon_exists', 'There is already a coupon with this code.');
  return err;
}
