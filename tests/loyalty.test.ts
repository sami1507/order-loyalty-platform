import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  customerAccount,
  customerIdFromToken,
  requestOtp,
  staffDemoLogin,
  staffFromToken,
  staffLogin,
  verifyOtp,
} from '@/server/auth';
import { query, readAs } from '@/server/db';
import {
  acceptOrder,
  cancelOrder,
  completeOrder,
  confirmPayment,
  markReady,
  rejectOrder,
  trackedOrder,
} from '@/server/orders';
import {
  bar,
  cashier,
  cleanState,
  closeDb,
  demoCustomerId,
  forceOpen,
  kitchen,
  line,
  manager,
  orderRow,
  PASSWORD,
  place,
  resetDb,
} from './helpers';

beforeAll(resetDb);
beforeEach(async () => {
  await cleanState();
  await forceOpen();
});
afterAll(closeDb);

const burger = () => line('classic-burger', 1, ['doneness:Medium']); // 42.00
const latte = () => line('latte', 1, ['size:Small', 'milk:Whole', 'sugar:Regular']); // 16.00
const wallet = async (customerId: number) =>
  (
    await query<{ balance: number; reserved: number }>(
      'select balance, reserved from loyalty_accounts where customer_id = $1',
      [customerId],
    )
  )[0]!;
const ledger = async (customerId: number) =>
  await query<{ kind: string; points: number }>(
    'select kind, points from loyalty_ledger where customer_id = $1 and order_id is not null order by id',
    [customerId],
  );
/** The ledger is the source of truth: its sum must always equal what the wallet can spend. */
async function expectLedgerMatchesWallet(customerId: number) {
  const [sum] = await query<{ total: number }>(
    'select coalesce(sum(points), 0)::int as total from loyalty_ledger where customer_id = $1',
    [customerId],
  );
  const w = await wallet(customerId);
  expect(sum!.total).toBe(w.balance - w.reserved);
}

async function serve(
  orderId: number,
  pickupCode: string,
  { pay = 'after' as 'before' | 'after' | 'never' } = {},
) {
  const front = await cashier();
  await acceptOrder(front, orderId);
  if (pay === 'before') await confirmPayment(front, orderId);
  const stations = (
    await query<{ station_code: string }>(
      'select distinct station_code from order_items where order_id = $1',
      [orderId],
    )
  ).map((s) => s.station_code);
  if (stations.includes('kitchen')) await markReady(await kitchen(), orderId);
  if (stations.includes('bar')) await markReady(await bar(), orderId);
  await completeOrder(front, orderId, pickupCode);
  if (pay === 'after') await confirmPayment(front, orderId);
}

describe('earning points', () => {
  it('grants points once, only when the order is both handed over and paid — handover first', async () => {
    const customerId = await demoCustomerId();
    const { order } = await place([await burger(), await latte()], { customerId });
    const front = await cashier();
    await acceptOrder(front, order.id);
    await markReady(await kitchen(), order.id);
    await markReady(await bar(), order.id);
    await completeOrder(front, order.id, order.pickupCode);
    expect((await orderRow(order.id)).points_awarded).toBeNull(); // delivered, not paid yet
    expect((await wallet(customerId)).balance).toBe(250);

    await confirmPayment(front, order.id);
    expect((await orderRow(order.id)).points_awarded).toBe(58); // 58.00 → 58 points
    expect((await wallet(customerId)).balance).toBe(308);

    await confirmPayment(front, order.id); // a second tap, a retry, another cashier
    await confirmPayment(await manager(), order.id);
    expect((await wallet(customerId)).balance).toBe(308);
    expect(await ledger(customerId)).toEqual([{ kind: 'earn', points: 58 }]);
    await expectLedgerMatchesWallet(customerId);
  });

  it('grants the same points when payment is confirmed before handover', async () => {
    const customerId = await demoCustomerId();
    const { order } = await place([await burger()], { customerId });
    const front = await cashier();
    await acceptOrder(front, order.id);
    await confirmPayment(front, order.id);
    expect((await orderRow(order.id)).points_awarded).toBeNull(); // paid, not delivered yet
    await markReady(await kitchen(), order.id);
    await completeOrder(front, order.id, order.pickupCode);
    expect((await orderRow(order.id)).points_awarded).toBe(42);
    expect((await wallet(customerId)).balance).toBe(292);
    const kinds = (
      await query('select kind from order_events where order_id = $1 order by id', [order.id])
    ).map((e) => e.kind);
    expect(kinds.filter((k) => k === 'points_awarded')).toHaveLength(1);
  });

  it('survives two cashiers confirming payment at the same moment', async () => {
    const customerId = await demoCustomerId();
    const { order } = await place([await burger()], { customerId });
    await serve(order.id, order.pickupCode, { pay: 'never' });
    await Promise.all([
      confirmPayment(await cashier(), order.id),
      confirmPayment(await manager(), order.id),
      confirmPayment(await cashier(), order.id),
    ]);
    expect((await wallet(customerId)).balance).toBe(292);
    expect(await ledger(customerId)).toEqual([{ kind: 'earn', points: 42 }]);
  });

  it('gives nothing to guests, and nothing for cancelled or unpaid orders', async () => {
    const customerId = await demoCustomerId();
    const guest = await place([await burger()]);
    await serve(guest.order.id, guest.order.pickupCode);
    expect((await orderRow(guest.order.id)).points_awarded).toBeNull();

    const cancelled = await place([await burger()], { customerId });
    await acceptOrder(await cashier(), cancelled.order.id);
    await confirmPayment(await cashier(), cancelled.order.id);
    await cancelOrder(await manager(), cancelled.order.id, 'Customer left');
    expect(await orderRow(cancelled.order.id)).toMatchObject({
      points_awarded: null,
      payment_status: 'refunded',
    });
    await expect(confirmPayment(await cashier(), cancelled.order.id)).rejects.toMatchObject({
      code: 'invalid_transition',
    });
    expect((await wallet(customerId)).balance).toBe(250);
  });

  it('earns on what was actually paid, after coupon and redeemed points', async () => {
    const customerId = await demoCustomerId();
    // 42.00 − 10 % (4.20) − 100 points (5.00) = 32.80 → 32 points
    const { order } = await place([await burger()], {
      customerId,
      couponCode: 'WELCOME10',
      redeemPoints: 100,
    });
    expect(order).toMatchObject({ couponDiscountMinor: 420, pointsDiscountMinor: 500, totalMinor: 3280 });
    await serve(order.id, order.pickupCode);
    expect((await orderRow(order.id)).points_awarded).toBe(32);
    expect(await wallet(customerId)).toEqual({ balance: 250 - 100 + 32, reserved: 0 });
    expect(await ledger(customerId)).toEqual([
      { kind: 'reserve', points: -100 },
      { kind: 'commit', points: 0 },
      { kind: 'earn', points: 32 },
    ]);
    await expectLedgerMatchesWallet(customerId);
  });
});

describe('redeeming points', () => {
  it('holds points while the order is open and gives them back if it is rejected', async () => {
    const customerId = await demoCustomerId();
    const { order } = await place([await burger()], { customerId, redeemPoints: 200 });
    expect(await wallet(customerId)).toEqual({ balance: 250, reserved: 200 });
    expect((await customerAccount(customerId))!.account).toMatchObject({ points: 50, reservedPoints: 200 });
    await expectLedgerMatchesWallet(customerId);

    await rejectOrder(await cashier(), order.id, 'Out of buns');
    expect(await wallet(customerId)).toEqual({ balance: 250, reserved: 0 });
    expect(await ledger(customerId)).toEqual([
      { kind: 'reserve', points: -200 },
      { kind: 'release', points: 200 },
    ]);
    await expectLedgerMatchesWallet(customerId);
  });

  it('cannot spend the same points twice from two devices at once', async () => {
    const customerId = await demoCustomerId(); // 250 points: enough for one 200-point redemption, not two
    const results = await Promise.allSettled([
      place([await burger()], { customerId, redeemPoints: 200, guestId: randomUUID() }),
      place([await burger()], { customerId, redeemPoints: 200, guestId: randomUUID() }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason).toMatchObject({
      code: 'cart_changed',
      details: { issues: [expect.objectContaining({ code: 'points_insufficient' })] },
    });
    expect(await wallet(customerId)).toEqual({ balance: 250, reserved: 200 });
    expect((await query('select count(*) as n from orders'))[0]!.n).toBe(1);
    await expectLedgerMatchesWallet(customerId);
  });

  it('never lets the database store a negative or over-reserved wallet', async () => {
    const customerId = await demoCustomerId();
    await expect(
      query('update loyalty_accounts set balance = -1 where customer_id = $1', [customerId]),
    ).rejects.toThrow(/check/);
    await expect(
      query('update loyalty_accounts set reserved = balance + 1 where customer_id = $1', [customerId]),
    ).rejects.toThrow(/check/);
  });

  it('frees a coupon use when the order it was used on is rejected', async () => {
    await query(`update coupons set max_uses = 1 where code = 'WELCOME10'`);
    const first = await place([await burger()], { couponCode: 'WELCOME10' });
    await expect(place([await burger()], { couponCode: 'WELCOME10' })).rejects.toMatchObject({
      code: 'cart_changed',
    });
    await rejectOrder(await cashier(), first.order.id, 'Closed kitchen');
    expect((await place([await burger()], { couponCode: 'WELCOME10' })).order.couponDiscountMinor).toBe(420);
  });
});

describe('accounts and sign-in', () => {
  it('signs staff in with a password and never says which part was wrong', async () => {
    const { token, user } = await staffLogin('Cashier@Mawqid.demo', PASSWORD);
    expect(user).toMatchObject({ role: 'cashier', isDeveloper: false, branchId: 1 });
    expect((await staffFromToken(token))!.email).toBe('cashier@mawqid.demo');
    expect(await staffFromToken('made-up')).toBeNull();
    await expect(staffLogin('cashier@mawqid.demo', 'wrong')).rejects.toMatchObject({
      status: 401,
      code: 'invalid_credentials',
    });
    await expect(staffLogin('nobody@mawqid.demo', PASSWORD)).rejects.toMatchObject({
      status: 401,
      code: 'invalid_credentials',
    });
    // Sessions are stored as digests, passwords as salted hashes.
    const [session] = await query<{ token_hash: string }>('select token_hash from staff_sessions');
    expect(session!.token_hash).not.toBe(token);
    const [u] = await query<{ password_hash: string }>(
      `select password_hash from users where email = 'cashier@mawqid.demo'`,
    );
    expect(u!.password_hash).not.toContain(PASSWORD);
    expect((await staffDemoLogin('kitchen@mawqid.demo')).user).toMatchObject({
      role: 'prep',
      stationCode: 'kitchen',
    });
  });

  it("verifies a phone with a one-time code, limits wrong guesses, and attaches this browser's open orders", async () => {
    const guestId = randomUUID();
    const mine = await place([await latte()], { guestId });
    const someoneElse = await place([await latte()], { contactPhone: '+972520000002' });

    const { phone, demoCode } = await requestOtp(1, '052-000 0002');
    expect(phone).toBe('+972520000002');
    const wrong = demoCode === '000000' ? '111111' : '000000';
    await expect(verifyOtp(1, phone, wrong, 'Lina', guestId)).rejects.toMatchObject({ code: 'invalid_code' });
    expect((await query('select attempts from otp_codes'))[0]).toEqual({ attempts: 1 });

    const { token, customerId } = await verifyOtp(1, phone, demoCode, 'Lina', guestId);
    expect(await customerIdFromToken(token)).toBe(customerId);
    await expect(verifyOtp(1, phone, demoCode, 'Lina', guestId)).rejects.toMatchObject({
      code: 'invalid_code',
    }); // single use

    // The guest cookie proves ownership; typing someone's phone number into an order does not.
    expect((await orderRow(mine.order.id)).customer_id).toBe(customerId);
    expect((await orderRow(someoneElse.order.id)).customer_id).toBeNull();
    expect((await customerAccount(customerId))!.account).toMatchObject({ name: 'Lina', points: 0 });

    // Five wrong guesses burn the code.
    const next = await requestOtp(1, phone);
    for (let i = 0; i < 5; i++) await verifyOtp(1, phone, 'x', 'Lina', null).catch(() => undefined);
    await expect(verifyOtp(1, phone, next.demoCode, 'Lina', null)).rejects.toMatchObject({
      code: 'invalid_code',
    });
  });

  it('shows a customer only their own wallet and orders', async () => {
    const demo = await demoCustomerId();
    const { demoCode, phone } = await requestOtp(1, '+972520000003');
    const { customerId: other } = await verifyOtp(1, phone, demoCode, 'Other', null);
    const { order } = await place([await latte()], { customerId: demo });

    const seen = await readAs({ role: 'client', customerId: other }, async (db) => ({
      customers: await query('select id from customers', [], db),
      wallets: await query('select customer_id from loyalty_accounts', [], db),
      ledger: await query('select customer_id from loyalty_ledger', [], db),
      orders: await query('select id from orders', [], db),
    }));
    expect(seen).toEqual({
      customers: [{ id: other }],
      wallets: [{ customer_id: other }],
      ledger: [],
      orders: [],
    });
    await expect(trackedOrder({ role: 'client', customerId: other }, order.id)).rejects.toMatchObject({
      status: 404,
    });
    expect((await trackedOrder({ role: 'client', customerId: demo }, order.id)).hasAccount).toBe(true);
  });
});
