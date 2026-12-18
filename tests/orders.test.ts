import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { query, readAs } from '@/server/db';
import {
  acceptOrder,
  adjustEta,
  cancelByCustomer,
  cancelOrder,
  completeOrder,
  confirmPayment,
  displayBoard,
  markArrived,
  notifications,
  rateOrder,
  simulatePayment,
  markReady,
  orderIdForToken,
  placeOrder,
  rejectOrder,
  staffBoard,
  startOrder,
  trackedOrder,
} from '@/server/orders';
import {
  BRANCH,
  bar,
  cashier,
  cleanState,
  closeDb,
  forceOpen,
  kitchen,
  line,
  manager,
  orderRow,
  place,
  productId,
  quote,
  resetDb,
} from './helpers';

beforeAll(resetDb);
beforeEach(async () => {
  await cleanState();
  await forceOpen();
});
afterAll(closeDb);

const burger = () => line('classic-burger', 1, ['doneness:Medium']);
const latte = () => line('latte', 1, ['size:Small', 'milk:Whole', 'sugar:Regular']);
const rejects = (p: Promise<unknown>, code: string, status = 409) =>
  expect(p).rejects.toMatchObject({ code, status });

describe('placing an order', () => {
  it('isolates event history, refuses live simulation and prevents early ratings', async () => {
    const guestId = randomUUID();
    const { order } = await place([await burger()], { guestId });
    expect(await notifications({ role: 'client', guestId })).toEqual([
      expect.objectContaining({ kind: 'placed', orderId: order.id }),
    ]);
    expect(await notifications({ role: 'client', guestId: randomUUID() })).toEqual([]);
    await rejects(rateOrder(order.id, 4), 'invalid_transition');
    await rejects(simulatePayment(order.id, true), 'sandbox_only', 403);
    expect((await orderRow(order.id)).payment_status).toBe('unpaid');
  });
  it('saves a priced snapshot and answers with a number, a pickup code and a tracking secret', async () => {
    const guestId = randomUUID();
    const { order, trackingToken, replayed } = await place([await burger(), await latte()], {
      guestId,
      note: ' No rush ',
    });
    expect(replayed).toBe(false);
    expect(order).toMatchObject({
      code: '1001',
      status: 'pending',
      paymentStatus: 'unpaid',
      totalMinor: 5800,
      note: 'No rush',
    });
    expect(order.pickupCode).toMatch(/^\d{4}$/);
    expect(order.items.map((i) => [i.nameEn, i.qty, i.stationCode])).toEqual([
      ['Classic burger', 1, 'kitchen'],
      ['Latte', 1, 'bar'],
    ]);
    expect(order.etaFrom).toBeNull(); // no promise before the shop accepts

    // Only a digest of the secret is stored.
    const row = await orderRow(order.id);
    expect(row.tracking_token_hash).not.toContain(trackingToken);
    expect(await orderIdForToken(trackingToken)).toBe(order.id);
  });

  it('keeps what was ordered when the product is renamed or repriced later', async () => {
    const { order } = await place([await burger()]);
    await query(
      `update products set name_en = 'Smash burger', price_minor = 9900 where slug = 'classic-burger'`,
    );
    const again = await trackedOrder({ role: 'client', orderId: order.id }, order.id);
    expect(again.items[0]).toMatchObject({ nameEn: 'Classic burger', unitPriceMinor: 4200 });
    expect(again.totalMinor).toBe(4200);
  });

  it('creates one order for a repeated or double-clicked request and returns the same link', async () => {
    const lines = [await burger()];
    const input = {
      lines,
      contactName: 'Dana',
      contactPhone: '+972500000011',
      expectedTotalMinor: 4200,
      idempotencyKey: randomUUID(),
      locale: 'ar' as const,
      guestId: randomUUID(),
      branchId: BRANCH,
    };
    const [a, b] = await Promise.all([placeOrder(input), placeOrder(input)]); // double click
    const c = await placeOrder(input); // retry after a lost response
    expect(new Set([a.order.id, b.order.id, c.order.id]).size).toBe(1);
    expect(new Set([a.trackingToken, b.trackingToken, c.trackingToken]).size).toBe(1);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(c.replayed).toBe(true);
    expect((await query('select count(*) as n from orders'))[0]!.n).toBe(1);
  });

  it('refuses to save when the price or availability changed since the customer looked', async () => {
    const lines = [await burger()];
    const seen = await quote(lines);
    await query(`update products set price_minor = 4500 where slug = 'classic-burger'`);
    const input = {
      lines,
      contactName: 'Dana',
      contactPhone: '+972500000011',
      expectedTotalMinor: seen.totalMinor,
      idempotencyKey: randomUUID(),
      locale: 'ar' as const,
      guestId: randomUUID(),
      branchId: BRANCH,
    };
    await expect(placeOrder(input)).rejects.toMatchObject({
      code: 'price_changed',
      details: { quote: { totalMinor: 4500 } },
    });

    await query(`update products set is_available = false where slug = 'classic-burger'`);
    await expect(placeOrder({ ...input, expectedTotalMinor: 4500 })).rejects.toMatchObject({
      code: 'cart_changed',
      details: { issues: [expect.objectContaining({ code: 'product_unavailable' })] },
    });
    expect((await query('select count(*) as n from orders'))[0]!.n).toBe(0);
  });

  it('sells the last piece to exactly one of two simultaneous customers', async () => {
    await query(`update products set stock_qty = 1 where slug = 'chocolate-cookie'`);
    const cookie = [await line('chocolate-cookie', 1)];
    const results = await Promise.allSettled([place(cookie), place(cookie)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({ code: 'cart_changed' });
    expect(
      (await query(`select stock_qty from products where slug = 'chocolate-cookie'`))[0]!.stock_qty,
    ).toBe(0);
  });

  it('checks opening hours on the server clock, and keeps tracking alive after closing', async () => {
    const { order, trackingToken } = await place([await latte()]);
    await query('delete from hours_overrides');
    await query(
      `insert into hours_overrides (branch_id, mode, until, reason) values ($1, 'closed', now() + interval '1 hour', 'Closed early')`,
      [BRANCH],
    );
    await rejects(place([await latte()]), 'shop_closed');
    expect(
      (await trackedOrder({ role: 'client', orderId: await orderIdForToken(trackingToken) }, order.id)).code,
    ).toBe(order.code);

    await query('delete from hours_overrides');
    await forceOpen();
    await query(`update branches set accepting_orders = false, paused_reason = 'Rush hour' where id = $1`, [
      BRANCH,
    ]);
    await expect(place([await latte()])).rejects.toMatchObject({
      code: 'orders_paused',
      details: { reason: 'Rush hour' },
    });
  });
});

describe('who can see an order', () => {
  it('shows it to the holder of its secret and to its guest, and to nobody else', async () => {
    const guestId = randomUUID();
    const { order } = await place([await latte()], { guestId });
    const other = await place([await burger()]);

    // Row-level security: for a stranger the row simply is not there.
    await rejects(trackedOrder({ role: 'client' }, order.id), 'not_found', 404);
    await rejects(trackedOrder({ role: 'client', guestId: randomUUID() }, order.id), 'not_found', 404);
    await rejects(trackedOrder({ role: 'client', orderId: other.order.id }, order.id), 'not_found', 404);
    expect((await trackedOrder({ role: 'client', guestId }, order.id)).id).toBe(order.id);
    await rejects(orderIdForToken('1001'), 'not_found', 404); // the public number opens nothing

    const visible = await readAs({ role: 'client', guestId }, (db) =>
      query<{ id: number }>('select id from orders', [], db),
    );
    expect(visible.map((o) => o.id)).toEqual([order.id]);
    const items = await readAs({ role: 'client', guestId }, (db) =>
      query('select order_id from order_items', [], db),
    );
    expect(items.every((i) => i.order_id === order.id)).toBe(true);
    // No grant at all on staff or session tables.
    await expect(
      readAs({ role: 'client', guestId }, (db) => query('select * from users', [], db)),
    ).rejects.toThrow(/permission denied/);
  });

  it('keeps staff inside their own branch', async () => {
    const { order } = await place([await latte()]);
    await query(
      `insert into branches (shop_id, slug, name_ar, name_en, address_ar, address_en, latitude, longitude)
       values (1, 'second', 'فرع ثانٍ', 'Second branch', 'عنوان', 'Address', 32.8, 35.0)`,
    );
    const [other] = await query<{ id: number }>(`select id from branches where slug = 'second'`);
    const outsider = { ...(await cashier()), branchId: other!.id };
    expect(await staffBoard(outsider)).toEqual([]);
    await rejects(acceptOrder(outsider, order.id), 'not_found', 404);
    expect((await staffBoard(await cashier())).map((o) => o.id)).toEqual([order.id]);
  });

  it('gives the public screen order codes and nothing personal', async () => {
    const a = await place([await latte()], { contactName: 'Private Name', contactPhone: '+972501112233' });
    const b = await place([await latte()]);
    await acceptOrder(await cashier(), a.order.id);
    await acceptOrder(await cashier(), b.order.id);
    await markReady(await bar(), b.order.id);
    const board = await displayBoard(BRANCH);
    expect(board).toEqual({ preparing: ['1001'], ready: ['1002'] });
    expect(JSON.stringify(board)).not.toMatch(/Private|97250/);
  });
});

describe('order lifecycle and permissions', () => {
  it('walks pending → accepted → preparing → ready → completed with absolute promised times', async () => {
    const { order } = await place([await latte()]);
    const front = await cashier();
    await acceptOrder(front, order.id);
    let row = await orderRow(order.id);
    expect(row.status).toBe('accepted');
    expect(Math.round((row.eta_from - row.accepted_at) / 60000)).toBe(10);
    expect(Math.round((row.eta_to - row.accepted_at) / 60000)).toBe(15);

    await startOrder(await bar(), order.id);
    await markReady(await bar(), order.id);
    expect((await orderRow(order.id)).status).toBe('ready');

    await rejects(
      completeOrder(front, order.id, '0000' === order.pickupCode ? '1111' : '0000'),
      'wrong_pickup_code',
    );
    await completeOrder(front, order.id, order.pickupCode);
    row = await orderRow(order.id);
    expect(row).toMatchObject({ status: 'completed', payment_status: 'unpaid' }); // payment is its own track
    const kinds = (
      await query('select kind from order_events where order_id = $1 order by id', [order.id])
    ).map((e) => e.kind);
    expect(kinds).toEqual(['placed', 'accepted', 'preparing', 'station_ready', 'ready', 'completed']);
    await Promise.all([rateOrder(order.id, 5), rateOrder(order.id, 5)]);
    expect((await trackedOrder({ role: 'client', orderId: order.id }, order.id)).rating).toBe(5);
    await rejects(rateOrder(order.id, 1), 'already_rated');
  });

  it('rejects transitions that skip steps or repeat', async () => {
    const { order } = await place([await latte()]);
    const front = await cashier();
    await rejects(completeOrder(front, order.id, order.pickupCode), 'invalid_transition');
    await rejects(markReady(front, order.id), 'invalid_transition');
    await rejects(adjustEta(front, order.id, { addMinutes: 5 }), 'invalid_transition');
    await acceptOrder(front, order.id);
    await rejects(acceptOrder(front, order.id), 'invalid_transition');
    await rejects(rejectOrder(front, order.id, 'Too late'), 'invalid_transition');
  });

  it('waits for every station before the order is ready, unless a front-of-house override is recorded', async () => {
    const { order } = await place([await burger(), await latte()]);
    const front = await cashier();
    await acceptOrder(front, order.id);
    await markReady(await bar(), order.id); // drinks done, burger still on the grill
    expect((await orderRow(order.id)).status).toBe('preparing');
    await rejects(markReady(await bar(), order.id), 'nothing_to_mark');
    await expect(markReady(front, order.id)).rejects.toMatchObject({
      code: 'items_not_ready',
      details: { stations: ['kitchen'] },
    });
    await markReady(await kitchen(), order.id);
    expect((await orderRow(order.id)).status).toBe('ready');

    const second = await place([await burger(), await latte()]);
    await acceptOrder(front, second.order.id);
    await markReady(front, second.order.id, 'Customer is leaving, burger boxed as is');
    expect((await orderRow(second.order.id)).status).toBe('ready');
    const [log] = await query(`select action, reason from audit_log where action = 'order.ready_override'`);
    expect(log).toMatchObject({ reason: 'Customer is leaving, burger boxed as is' });
  });

  it('separates what each role may do', async () => {
    const { order } = await place([await burger()]);
    const prep = await kitchen();
    await rejects(acceptOrder(prep, order.id), 'role_required', 403);
    await rejects(confirmPayment(prep, order.id), 'role_required', 403);
    await acceptOrder(await cashier(), order.id);
    await rejects(adjustEta(prep, order.id, { addMinutes: 5 }), 'role_required', 403);
    // Cancelling after acceptance is a lead's call, with a reason on record.
    await rejects(cancelOrder(await cashier(), order.id, 'Changed mind'), 'role_required', 403);
    await cancelOrder(await manager(), order.id, 'Grill broke down');
    expect(await orderRow(order.id)).toMatchObject({
      status: 'cancelled',
      closed_reason: 'Grill broke down',
    });
    expect((await query(`select reason from audit_log where action = 'order.cancel'`))[0]).toEqual({
      reason: 'Grill broke down',
    });
  });

  it('lets the customer cancel only while the shop has not accepted, and restocks on rejection', async () => {
    await query(`update products set stock_qty = 5 where slug = 'chocolate-cookie'`);
    const stock = async () =>
      (await query(`select stock_qty from products where slug = 'chocolate-cookie'`))[0]!.stock_qty;
    const a = await place([await line('chocolate-cookie', 2)]);
    expect(await stock()).toBe(3);
    await cancelByCustomer(a.order.id);
    expect(await stock()).toBe(5);
    expect(await orderRow(a.order.id)).toMatchObject({ status: 'cancelled', closed_reason: 'customer' });

    const b = await place([await line('chocolate-cookie', 2)]);
    await rejectOrder(await cashier(), b.order.id, 'Sold the last ones at the counter');
    expect(await stock()).toBe(5);

    const c = await place([await line('chocolate-cookie', 1)]);
    await acceptOrder(await cashier(), c.order.id);
    await rejects(cancelByCustomer(c.order.id), 'cancel_needs_staff');
  });

  it('moves the promised time by +10 or to a manual value with a reason, and logs both', async () => {
    const { order } = await place([await latte()]);
    const front = await cashier();
    await acceptOrder(front, order.id);
    const before = await orderRow(order.id);
    await adjustEta(front, order.id, { addMinutes: 10 });
    const after = await orderRow(order.id);
    expect(Math.round((after.eta_to - before.eta_to) / 60000)).toBe(10);
    expect(Math.round((after.eta_from - before.eta_from) / 60000)).toBe(10);

    await rejects(adjustEta(front, order.id, { minutesFromNow: 40 }), 'reason_required', 400);
    await adjustEta(front, order.id, { minutesFromNow: 40, reason: 'Oven restarted' });
    const manual = await orderRow(order.id);
    expect(Math.round((manual.eta_to - Date.now()) / 60000)).toBe(40);
    expect(manual.status).toBe('accepted'); // changing the time never changes the status
    const events = await query(
      `select note from order_events where order_id = $1 and kind = 'eta_changed' order by id`,
      [order.id],
    );
    expect(events).toEqual([{ note: null }, { note: 'Oven restarted' }]);
    expect((await query(`select count(*) as n from audit_log where action = 'order.eta'`))[0]!.n).toBe(2);
  });

  it('records "I have arrived" without touching the order status', async () => {
    const { order } = await place([await latte()]);
    await markArrived(order.id);
    await markArrived(order.id); // a second tap is harmless
    const row = await orderRow(order.id);
    expect(row.status).toBe('pending');
    expect(row.arrived_at).toBeInstanceOf(Date);
    expect((await query(`select count(*) as n from order_events where kind = 'arrived'`))[0]!.n).toBe(1);
    await acceptOrder(await cashier(), order.id);
    expect((await staffBoard(await cashier()))[0]).toMatchObject({
      status: 'accepted',
      arrivedAt: expect.any(String),
    });
  });

  it('never shows the pickup code to staff: the customer has to present it', async () => {
    const { order } = await place([await latte()]);
    const [onBoard] = await staffBoard(await cashier());
    expect(JSON.stringify(onBoard)).not.toContain(`"${order.pickupCode}"`);
    expect(onBoard).not.toHaveProperty('pickupCode');
    expect(onBoard).toMatchObject({ contactPhone: '+972500000099', isMember: false });
    expect(await productId('latte')).toBeGreaterThan(0);
  });
});
