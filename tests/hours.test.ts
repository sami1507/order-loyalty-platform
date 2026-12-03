import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { one, query } from '@/server/db';
import { branchById, openState } from '@/server/shop';
import { BRANCH, cleanState, closeDb, resetDb } from './helpers';

beforeAll(resetDb);
beforeEach(cleanState);
afterAll(closeDb);

const TZ = 'Asia/Jerusalem';
/** Open state at a local wall-clock moment, with next-change times formatted locally. */
async function at(local: string) {
  const row = await one<{ is_open: boolean; source: string; closes: string | null; opens: string | null }>(
    `select s.is_open, s.source,
            to_char(s.closes_at at time zone $2, 'Dy DD HH24:MI') as closes,
            to_char(s.opens_at at time zone $2, 'Dy DD HH24:MI') as opens
       from branch_open_state($1, ($3::timestamp at time zone $2)) s`,
    [BRANCH, TZ, local],
  );
  return row!;
}

describe('weekly schedule (Sun–Wed 09:00–23:00, Thu–Sat 09:00–00:30)', () => {
  it('is open inside the window and says when it closes', async () => {
    expect(await at('2026-12-06 10:00')).toEqual({
      is_open: true,
      source: 'schedule',
      closes: 'Sun 06 23:00',
      opens: null,
    });
  });

  it('is closed before opening and says when it opens', async () => {
    expect(await at('2026-12-06 08:59')).toMatchObject({ is_open: false, opens: 'Sun 06 09:00' });
    expect(await at('2026-12-06 23:00')).toMatchObject({ is_open: false, opens: 'Mon 07 09:00' });
  });

  it('keeps a late night open past midnight under the day it started on', async () => {
    expect(await at('2026-12-03 23:45')).toMatchObject({ is_open: true, closes: 'Fri 04 00:30' });
    expect(await at('2026-12-04 00:10')).toMatchObject({ is_open: true, closes: 'Fri 04 00:30' });
    expect(await at('2026-12-04 00:30')).toMatchObject({ is_open: false, opens: 'Fri 04 09:00' });
  });
});

describe('exceptions and overrides', () => {
  it('lets a dated exception close a day or give it special hours', async () => {
    await query(
      `insert into hours_exceptions (branch_id, on_date, is_closed, note) values ($1, '2026-12-08', true, 'Holiday')`,
      [BRANCH],
    );
    await query(
      `insert into hours_exceptions (branch_id, on_date, is_closed, opens, closes) values ($1, '2026-12-09', false, '12:00', '16:00')`,
      [BRANCH],
    );
    expect(await at('2026-12-08 12:00')).toMatchObject({ is_open: false, opens: 'Wed 09 12:00' });
    expect(await at('2026-12-09 10:00')).toMatchObject({ is_open: false, opens: 'Wed 09 12:00' });
    expect(await at('2026-12-09 15:00')).toMatchObject({ is_open: true, closes: 'Wed 09 16:00' });
  });

  it('keeps wall-clock times across a daylight-saving change', async () => {
    // Clocks go back at 02:00 on Sun 25 Oct 2026: a 20:00–04:00 night really lasts nine hours.
    await query(
      `insert into hours_exceptions (branch_id, on_date, is_closed, opens, closes) values ($1, '2026-10-24', false, '20:00', '04:00')`,
      [BRANCH],
    );
    const row = await one<{ hours: number; closes: string }>(
      `select extract(epoch from closes_at - opens_at) / 3600 as hours,
              to_char(closes_at at time zone $2, 'Dy DD HH24:MI') as closes
         from branch_intervals($1, '2026-10-24', '2026-10-24')`,
      [BRANCH, TZ],
    );
    expect(row).toEqual({ hours: 9, closes: 'Sun 25 04:00' });
    expect(await at('2026-10-25 03:30')).toMatchObject({ is_open: true, closes: 'Sun 25 04:00' });
  });

  it('lets a manager force the shop closed or open for a while', async () => {
    const override = (mode: string, from: string, until: string) =>
      query(
        `insert into hours_overrides (branch_id, mode, starts_at, until, reason)
         values ($1, $2, $3::timestamp at time zone $5, $4::timestamp at time zone $5, 'Private event')`,
        [BRANCH, mode, from, until, TZ],
      );
    await override('closed', '2026-12-06 12:00', '2026-12-06 15:00');
    expect(await at('2026-12-06 13:00')).toEqual({
      is_open: false,
      source: 'override',
      closes: null,
      opens: 'Sun 06 15:00',
    });
    expect(await at('2026-12-06 15:00')).toMatchObject({ is_open: true, source: 'schedule' });

    await override('open', '2026-12-07 01:00', '2026-12-07 03:00');
    expect(await at('2026-12-07 02:00')).toEqual({
      is_open: true,
      source: 'override',
      closes: 'Mon 07 03:00',
      opens: null,
    });

    // Forced open before the usual opening: when it ends the schedule has taken over, so it closes at 23:00.
    await override('open', '2026-12-08 07:00', '2026-12-08 09:30');
    expect(await at('2026-12-08 08:00')).toEqual({
      is_open: true,
      source: 'override',
      closes: 'Tue 08 23:00',
      opens: null,
    });

    // Closed past the end of the day: it reopens at the next scheduled opening.
    await override('closed', '2026-12-09 20:00', '2026-12-10 02:00');
    expect(await at('2026-12-09 21:00')).toMatchObject({ is_open: false, opens: 'Thu 10 09:00' });
  });
});

describe('open is not the same as taking orders', () => {
  it('reports a paused shop as open but not accepting, until the pause runs out', async () => {
    const open = new Date('2026-12-06T10:00:00+02:00');
    await query(
      `update branches set accepting_orders = false, paused_reason = 'Kitchen is full' where id = $1`,
      [BRANCH],
    );
    let state = await openState(await branchById(BRANCH), undefined, open);
    expect(state).toMatchObject({ isOpen: true, acceptingOrders: false, pausedReason: 'Kitchen is full' });

    await query(`update branches set paused_until = $2 where id = $1`, [
      BRANCH,
      new Date('2026-12-06T09:30:00+02:00'),
    ]);
    state = await openState(await branchById(BRANCH), undefined, open);
    expect(state).toMatchObject({ isOpen: true, acceptingOrders: true, pausedReason: null });

    const closed = await openState(
      await branchById(BRANCH),
      undefined,
      new Date('2026-12-06T07:00:00+02:00'),
    );
    expect(closed).toMatchObject({ isOpen: false, acceptingOrders: false, timeZone: TZ });
  });
});
