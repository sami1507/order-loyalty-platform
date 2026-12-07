import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handle } from '@/server/api';
import { one, query } from '@/server/db';
import {
  deleteException,
  saveCoupon,
  saveException,
  saveWeek,
  shopSettings,
  type CouponInput,
  type Interval,
} from '@/server/shopSettings';
import {
  BRANCH,
  cashier,
  cleanState,
  closeDb,
  forceOpen,
  line,
  manager,
  PASSWORD,
  place,
  quote,
  resetDb,
  staff,
} from './helpers';

const TZ = 'Asia/Jerusalem';

beforeAll(resetDb);
beforeEach(async () => {
  await cleanState();
  // Back to the seeded coupon and the seeded week: Sun–Wed 09:00–23:00, Thu–Sat 09:00–00:30.
  await query(`delete from coupons where code <> 'WELCOME10'`);
  await query(
    `update coupons set kind = 'percent', value = 10, min_subtotal_minor = 2000, starts_at = null, ends_at = null, version = 1`,
  );
  await query('delete from business_hours');
  for (let weekday = 0; weekday <= 6; weekday++) {
    await query('insert into business_hours (branch_id, weekday, opens, closes) values ($1, $2, $3, $4)', [
      BRANCH,
      weekday,
      '09:00',
      weekday >= 4 ? '00:30' : '23:00',
    ]);
  }
});
afterAll(closeDb);

const burger = () => line('classic-burger', 1, ['doneness:Medium']); // 42.00
const coupon = (over: Partial<CouponInput> = {}): CouponInput => ({
  code: 'LUNCH15',
  kind: 'percent',
  value: 15,
  minSubtotalMinor: 0,
  maxUses: null,
  startsOn: null,
  endsOn: null,
  isActive: true,
  ...over,
});
const rejects = (p: Promise<unknown>, code: string, status: number) =>
  expect(p).rejects.toMatchObject({ code, status });
const issues = async (code: string) =>
  (await quote([await burger()], { couponCode: code })).issues.map((i) => i.code);
/** A date in the shop's time zone, `offset` days from today. */
const day = async (offset: number) =>
  (await one<{ d: string }>(`select to_char((now() at time zone $1)::date + $2::int, 'YYYY-MM-DD') as d`, [
    TZ,
    offset,
  ]))!.d;
/** Is the shop open at this local wall-clock moment, and when does that change? */
async function at(local: string) {
  return (await one<{ is_open: boolean; closes: string | null; opens: string | null }>(
    `select s.is_open, to_char(s.closes_at at time zone $2, 'Dy DD HH24:MI') as closes,
            to_char(s.opens_at at time zone $2, 'Dy DD HH24:MI') as opens
       from branch_open_state($1, ($3::timestamp at time zone $2)) s`,
    [BRANCH, TZ, local],
  ))!;
}
const actions = async () =>
  (await query<{ action: string }>('select action from audit_log order by id')).map((a) => a.action);

describe('coupons', () => {
  it('a new code works in the cart straight away, and creating it is logged', async () => {
    const lead = await manager();
    await saveCoupon(lead, coupon());
    await saveCoupon(lead, coupon({ code: 'FIVEOFF', kind: 'amount', value: 500, minSubtotalMinor: 3000 }));

    expect(await quote([await burger()], { couponCode: 'LUNCH15' })).toMatchObject({
      couponDiscountMinor: 630,
      totalMinor: 3570,
    });
    expect(await quote([await burger()], { couponCode: 'FIVEOFF' })).toMatchObject({
      couponDiscountMinor: 500,
      totalMinor: 3700,
    });
    const small = await quote([await line('mineral-water', 1)], { couponCode: 'FIVEOFF' });
    expect(small.issues.map((i) => i.code)).toEqual(['coupon_min']);

    const { coupons } = await shopSettings(lead);
    expect(coupons.map((c) => [c.code, c.kind, c.value, c.usedCount, c.version])).toEqual([
      ['FIVEOFF', 'amount', 500, 0, 1],
      ['LUNCH15', 'percent', 15, 0, 1],
      ['WELCOME10', 'percent', 10, 0, 1],
    ]);
    expect(await actions()).toEqual(['coupon.create', 'coupon.create']);
  });

  it('respects switching a code off and the first and last day it is valid', async () => {
    const lead = await manager();
    const { id } = await saveCoupon(lead, coupon());
    const edit = (version: number, over: Partial<CouponInput>) =>
      saveCoupon(lead, coupon({ id, version, ...over }));

    await edit(1, { isActive: false });
    expect(await issues('LUNCH15')).toEqual(['coupon_invalid']);
    await edit(2, { startsOn: await day(1) }); // starts tomorrow
    expect(await issues('LUNCH15')).toEqual(['coupon_invalid']);
    await edit(3, { endsOn: await day(-1) }); // ended yesterday
    expect(await issues('LUNCH15')).toEqual(['coupon_invalid']);
    await edit(4, { startsOn: await day(0), endsOn: await day(0) }); // today only: valid until the day ends
    expect(await issues('LUNCH15')).toEqual([]);

    // What was typed is what comes back, as days in the shop's time zone.
    const saved = (await shopSettings(lead)).coupons.find((c) => c.id === id)!;
    expect(saved).toMatchObject({ startsOn: await day(0), endsOn: await day(0), version: 5, isActive: true });
    const [log] = await query<{ before: { isActive: boolean }; after: { isActive: boolean } }>(
      `select before, after from audit_log where action = 'coupon.update' order by id limit 1`,
    );
    expect([log!.before.isActive, log!.after.isActive]).toEqual([true, false]);
  });

  it('refuses a duplicate, a renamed code, impossible values and an out-of-date form — but a sale never blocks an edit', async () => {
    const lead = await manager();
    const { id } = await saveCoupon(lead, coupon());
    await rejects(saveCoupon(lead, coupon()), 'coupon_exists', 409);
    await rejects(saveCoupon(lead, coupon({ code: 'WELCOME10' })), 'coupon_exists', 409);
    await rejects(saveCoupon(lead, coupon({ code: 'HUGE', value: 101 })), 'coupon_percent', 400);
    await rejects(
      saveCoupon(lead, coupon({ code: 'BACK', startsOn: '2027-03-10', endsOn: '2027-03-01' })),
      'coupon_window',
      400,
    );
    await rejects(saveCoupon(lead, coupon({ id, version: 1, code: 'RENAMED' })), 'coupon_code_fixed', 400);
    await rejects(saveCoupon(lead, coupon({ id: 99999, version: 1 })), 'not_found', 404);

    // Two customers use the code. Using it does not move the version, so the open form still saves.
    await forceOpen();
    await place([await burger()], { couponCode: 'LUNCH15' });
    await place([await burger()], { couponCode: 'LUNCH15' });
    await expect(saveCoupon(lead, coupon({ id, version: 1, maxUses: 1 }))).rejects.toMatchObject({
      code: 'coupon_max_below_used',
      details: { used: 2 },
    });
    await saveCoupon(lead, coupon({ id, version: 1, maxUses: 2 }));
    expect(await issues('LUNCH15')).toEqual(['coupon_invalid']); // both uses are spent

    // A second screen still showing version 1 is told about the newer copy instead of overwriting it.
    await expect(saveCoupon(lead, coupon({ id, version: 1, value: 50 }))).rejects.toMatchObject({
      code: 'stale_settings',
      status: 409,
      details: { coupon: { version: 2, value: 15, maxUses: 2, usedCount: 2 } },
    });
  });
});

describe('weekly opening hours', () => {
  const week = async () => (await shopSettings(await manager())).week;

  it('a new schedule decides when the shop is open, including a break in the middle of the day', async () => {
    const lead = await manager();
    const before = await week();
    expect(before.days[0]).toEqual([{ opens: '09:00', closes: '23:00' }]);
    expect(before.days[4]).toEqual([{ opens: '09:00', closes: '00:30' }]);

    const days = before.days.map((d) => [...d]);
    days[0] = [
      { opens: '08:00', closes: '12:00' },
      { opens: '16:00', closes: '22:00' },
    ]; // Sunday, with a break
    days[1] = []; // closed on Mondays
    days[5] = [{ opens: '18:00', closes: '02:00' }]; // Friday evening into Saturday
    await saveWeek(lead, { signature: before.signature, days });

    // 13 December 2026 is a Sunday.
    expect(await at('2026-12-13 10:00')).toEqual({ is_open: true, closes: 'Sun 13 12:00', opens: null });
    expect(await at('2026-12-13 13:00')).toEqual({ is_open: false, closes: null, opens: 'Sun 13 16:00' });
    expect(await at('2026-12-13 17:00')).toEqual({ is_open: true, closes: 'Sun 13 22:00', opens: null });
    expect(await at('2026-12-14 12:00')).toEqual({ is_open: false, closes: null, opens: 'Tue 15 09:00' });
    expect(await at('2026-12-12 01:00')).toEqual({ is_open: true, closes: 'Sat 12 02:00', opens: null });
    expect(await at('2026-12-11 12:00')).toMatchObject({ is_open: false, opens: 'Fri 11 18:00' });

    const after = await shopSettings(lead);
    expect(after.week.days).toEqual(days);
    expect(after.week.signature).not.toBe(before.signature);
    // The seven-day preview is computed by the same function that accepts or refuses orders.
    expect(after.preview).toHaveLength(7);
    expect(after.preview.find((p) => p.weekday === 1)!.intervals).toEqual([]);
    expect(after.preview.find((p) => p.weekday === 5)!.intervals).toEqual([
      { opens: '18:00', closes: '02:00', nextDay: true },
    ]);
    expect(
      after.preview.find((p) => p.weekday === 0)!.intervals.map((i) => `${i.opens}-${i.closes}`),
    ).toEqual(['08:00-12:00', '16:00-22:00']);

    const [log] = await query<{ before: Interval[][]; after: Interval[][] }>(
      `select before, after from audit_log where action = 'hours.weekly'`,
    );
    expect([log!.before[1], log!.after[1]]).toEqual([[{ opens: '09:00', closes: '23:00' }], []]);

    // A second screen that loaded the old week cannot overwrite the new one.
    await rejects(saveWeek(lead, { signature: before.signature, days: before.days }), 'stale_settings', 409);
    expect((await week()).days).toEqual(days);
  });

  it('refuses periods that overlap — inside a day, across midnight and from Saturday night into Sunday', async () => {
    const lead = await manager();
    const base = await week();
    const tryWith = (change: (days: Interval[][]) => void) => {
      const days = base.days.map((d) => [...d]);
      change(days);
      return saveWeek(lead, { signature: base.signature, days });
    };
    await expect(
      tryWith(
        (d) =>
          (d[0] = [
            { opens: '09:00', closes: '14:00' },
            { opens: '13:00', closes: '18:00' },
          ]),
      ),
    ).rejects.toMatchObject({
      code: 'hours_overlap',
      details: { weekday: 0 },
    });
    await expect(
      tryWith((d) => {
        d[4] = [{ opens: '18:00', closes: '02:00' }];
        d[5] = [{ opens: '01:00', closes: '10:00' }];
      }),
    ).rejects.toMatchObject({
      code: 'hours_overlap',
      details: { weekday: 4 },
    });
    await expect(
      tryWith((d) => {
        d[6] = [{ opens: '20:00', closes: '03:00' }];
        d[0] = [{ opens: '02:00', closes: '08:00' }];
      }),
    ).rejects.toMatchObject({
      code: 'hours_overlap',
      details: { weekday: 6 },
    });
    await rejects(
      tryWith((d) => (d[2] = [{ opens: '10:00', closes: '10:00' }])),
      'hours_empty_period',
      400,
    );
    expect((await week()).signature).toBe(base.signature); // nothing was saved by the refused attempts

    // Periods that merely touch are fine.
    await tryWith(
      (d) =>
        (d[0] = [
          { opens: '09:00', closes: '13:00' },
          { opens: '13:00', closes: '18:00' },
        ]),
    );
    expect(await at('2026-12-13 13:00')).toMatchObject({ is_open: true, closes: 'Sun 13 18:00' });
  });
});

describe('dated exceptions', () => {
  it('a holiday closes its date, special hours replace the schedule, and removing it restores the week', async () => {
    const lead = await manager();
    const [holiday, short] = [await day(3), await day(4)];
    await saveException(lead, { date: holiday, isClosed: true, opens: null, closes: null, note: 'عطلة' });
    await saveException(lead, { date: short, isClosed: true, opens: null, closes: null, note: null });
    await saveException(lead, {
      date: short,
      isClosed: false,
      opens: '12:00',
      closes: '16:00',
      note: 'Stocktaking',
    }); // replaces, no duplicate

    let s = await shopSettings(lead);
    expect(s.exceptions).toEqual([
      { date: holiday, isClosed: true, opens: null, closes: null, note: 'عطلة' },
      { date: short, isClosed: false, opens: '12:00', closes: '16:00', note: 'Stocktaking' },
    ]);
    expect(s.preview.find((p) => p.date === holiday)).toMatchObject({ exception: true, intervals: [] });
    expect(s.preview.find((p) => p.date === short)).toMatchObject({
      exception: true,
      intervals: [{ opens: '12:00', closes: '16:00', nextDay: false }],
    });
    expect(await at(`${holiday} 12:00`)).toMatchObject({ is_open: false });
    expect(await at(`${short} 11:00`)).toMatchObject({ is_open: false });
    expect(await at(`${short} 13:00`)).toMatchObject({ is_open: true });

    await deleteException(lead, holiday);
    s = await shopSettings(lead);
    expect(s.exceptions.map((e) => e.date)).toEqual([short]);
    expect(s.preview.find((p) => p.date === holiday)).toMatchObject({
      exception: false,
      intervals: [expect.objectContaining({ opens: '09:00' })],
    });
    expect(await at(`${holiday} 12:00`)).toMatchObject({ is_open: true });
    await rejects(deleteException(lead, holiday), 'not_found', 404);
    expect(await actions()).toEqual([
      'hours.exception',
      'hours.exception',
      'hours.exception',
      'hours.exception_removed',
    ]);
  });

  it('refuses a date that has passed, a date that does not exist, and special hours without times', async () => {
    const lead = await manager();
    const closed = { isClosed: true, opens: null, closes: null, note: null };
    await rejects(saveException(lead, { date: await day(-1), ...closed }), 'exception_past', 400);
    await rejects(saveException(lead, { date: '2099-02-30', ...closed }), 'exception_date', 400);
    await rejects(
      saveException(lead, { date: await day(2), isClosed: false, opens: '10:00', closes: null, note: null }),
      'exception_times',
      400,
    );
    await rejects(
      saveException(lead, {
        date: await day(2),
        isClosed: false,
        opens: '10:00',
        closes: '10:00',
        note: null,
      }),
      'exception_times',
      400,
    );
    expect((await shopSettings(lead)).exceptions).toEqual([]);
  });
});

describe('who may change settings', () => {
  /** A signed-in browser, as far as the API can tell. */
  async function session(email?: string) {
    let cookie = '';
    const call = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
      const res = await handle(
        new Request(`http://shop.test${path}`, {
          method,
          headers: {
            cookie,
            ...(method === 'POST' ? { 'content-type': 'application/json', 'x-olp-client': 'web' } : {}),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
      for (const c of res.headers.getSetCookie()) cookie = c.split(';')[0]!;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return { status: res.status, body: (await res.json()) as any };
    };
    if (email)
      expect((await call('POST', '/api/staff/login', { email, password: PASSWORD })).status).toBe(200);
    return call;
  }

  it('lets the owner and the manager in, and nobody else', async () => {
    for (const who of [await cashier(), await staff('kitchen@mawqid.demo')]) {
      await rejects(shopSettings(who), 'role_required', 403);
      await rejects(saveCoupon(who, coupon()), 'role_required', 403);
      await rejects(
        saveWeek(who, { signature: 'x', days: [[], [], [], [], [], [], []] }),
        'role_required',
        403,
      );
      await rejects(
        saveException(who, { date: await day(2), isClosed: true, opens: null, closes: null, note: null }),
        'role_required',
        403,
      );
      await rejects(deleteException(who, await day(2)), 'role_required', 403);
    }
    expect((await shopSettings(await staff('owner@mawqid.demo'))).coupons).toHaveLength(1);

    expect((await (await session())('GET', '/api/staff/settings')).status).toBe(401);
    const till = await session('cashier@mawqid.demo');
    expect((await till('GET', '/api/staff/settings')).body.error.code).toBe('role_required');
    expect(
      (await till('POST', '/api/staff/settings', { action: 'exception.delete', date: await day(2) })).status,
    ).toBe(403);
    expect(await actions()).toEqual([]);
  });

  it('validates what is sent and answers a save with the fresh settings', async () => {
    const lead = await session('manager@mawqid.demo');
    const loaded = (await lead('GET', '/api/staff/settings')).body;
    expect(loaded).toMatchObject({
      timeZone: TZ,
      today: await day(0),
      week: { signature: expect.any(String) },
    });

    const bad = [
      { action: 'coupon.save', ...coupon({ code: 'ab' }) },
      { action: 'coupon.save', ...coupon({ value: 0 }) },
      { action: 'coupon.save', ...coupon({ id: 1 }) }, // an edit without a version
      { action: 'hours.save', signature: loaded.week.signature, days: loaded.week.days.slice(0, 6) },
      {
        action: 'hours.save',
        signature: loaded.week.signature,
        days: [[{ opens: '25:00', closes: '26:00' }], [], [], [], [], [], []],
      },
      { action: 'exception.save', date: 'tomorrow', isClosed: true, opens: null, closes: null },
      { action: 'settings.wipe' },
    ];
    for (const body of bad) expect((await lead('POST', '/api/staff/settings', body)).status).toBe(400);

    // Lower case is accepted and stored the way customers will see it.
    const made = await lead('POST', '/api/staff/settings', {
      action: 'coupon.save',
      ...coupon({ code: 'spring5', value: 5 }),
    });
    expect(made.status).toBe(200);
    expect(made.body.settings.coupons.map((c: { code: string }) => c.code)).toEqual(['SPRING5', 'WELCOME10']);
    expect(made.body.id).toBe(made.body.settings.coupons[0].id);

    const days = loaded.week.days.map((d: Interval[]) => [...d]);
    days[2] = [{ opens: '10:00', closes: '20:00' }];
    const saved = await lead('POST', '/api/staff/settings', {
      action: 'hours.save',
      signature: loaded.week.signature,
      days,
    });
    expect(saved.body.settings.week.days[2]).toEqual([{ opens: '10:00', closes: '20:00' }]);
    const again = await lead('POST', '/api/staff/settings', {
      action: 'hours.save',
      signature: loaded.week.signature,
      days,
    });
    expect(again.body.error).toMatchObject({ code: 'stale_settings' });
  });
});
