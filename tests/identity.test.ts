import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handle } from '@/server/api';
import { query } from '@/server/db';
import { saveIdentity, shopIdentity, type IdentityValues } from '@/server/identity';
import { acceptOrder, completeOrder, confirmPayment, markReady } from '@/server/orders';
import { shopInfo } from '@/server/shop';
import {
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
  quote,
  resetDb,
  staff,
} from './helpers';

const owner = () => staff('owner@mawqid.demo');
let seeded: IdentityValues;

beforeAll(async () => {
  await resetDb();
  seeded = (await shopIdentity(await owner())).values;
});
beforeEach(async () => {
  await cleanState(); // also removes every order, so nothing is locked
  const boss = await owner();
  await saveIdentity(boss, (await shopIdentity(boss)).signature, seeded);
  await query('truncate audit_log');
});
afterAll(closeDb);

const rejects = (p: Promise<unknown>, code: string, status: number) =>
  expect(p).rejects.toMatchObject({ code, status });
/** Save the seeded values with some fields changed, quoting the current fingerprint. */
async function save(over: Partial<IdentityValues>, as = owner()) {
  const who = await as;
  const { signature } = await shopIdentity(await owner());
  return saveIdentity(who, signature, { ...seeded, ...over });
}
const burger = () => line('classic-burger', 1, ['doneness:Medium']); // 42.00

describe('shop identity', () => {
  it('starts from the seeded demo shop and says so', async () => {
    const identity = await shopIdentity(await owner());
    expect(identity.values).toMatchObject({
      nameEn: 'Mawqid',
      kind: 'mixed',
      currency: 'ILS',
      timeZone: 'Asia/Jerusalem',
      isDemo: true,
      isDemoLocation: true,
      basePrepMin: 10,
      basePrepMax: 15,
      serviceFeeMinor: 0,
      taxRateBp: 0,
      loyaltyEarnPerUnit: 1,
      loyaltyBlockPoints: 100,
      loyaltyBlockValueMinor: 500,
    });
    expect(identity).toMatchObject({ locked: false, kinds: ['restaurant', 'cafe', 'drinks', 'mixed'] });
  });

  it('what the owner saves is what customers are shown, and only the changed fields are logged', async () => {
    const { changed } = await save({
      nameAr: 'بيت القهوة',
      nameEn: 'Coffee House',
      taglineEn: null,
      kind: 'cafe',
      isDemo: false,
      addressEn: '5 Market Street, Haifa',
      latitude: 32.8191234567,
      longitude: 34.9983,
      phone: '+972 4-000-0000',
      isDemoLocation: false,
      basePrepMin: 12,
      basePrepMax: 20,
      cancelPolicyEn: 'Call us to cancel.',
    });
    expect(changed.sort()).toEqual([
      'addressEn',
      'basePrepMax',
      'basePrepMin',
      'cancelPolicyEn',
      'isDemo',
      'isDemoLocation',
      'kind',
      'latitude',
      'longitude',
      'nameAr',
      'nameEn',
      'phone',
      'taglineEn',
    ]);
    const info = await shopInfo();
    expect(info.shop).toMatchObject({
      nameAr: 'بيت القهوة',
      nameEn: 'Coffee House',
      kind: 'cafe',
      taglineEn: null,
      isDemo: false,
    });
    expect(info.branch).toMatchObject({
      addressEn: '5 Market Street, Haifa',
      latitude: 32.819123,
      longitude: 34.9983,
      phone: '+972 4-000-0000',
      isDemoLocation: false,
      basePrepMin: 12,
      basePrepMax: 20,
      cancelPolicyEn: 'Call us to cancel.',
    });
    // The usual preparation promise follows the new window.
    expect((await quote([await line('mineral-water', 1)])).eta).toMatchObject({
      minMinutes: 12,
      maxMinutes: 20,
    });

    const [log] = await query<{
      action: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
    }>('select action, before, after from audit_log');
    expect(log!.action).toBe('identity.update');
    expect(Object.keys(log!.after).sort()).toEqual(changed.sort());
    expect([log!.before.nameEn, log!.after.nameEn, log!.before.basePrepMin, log!.after.basePrepMin]).toEqual([
      'Mawqid',
      'Coffee House',
      10,
      12,
    ]);

    // Saving the same values again changes nothing and logs nothing.
    const again = await saveIdentity(
      await owner(),
      (await shopIdentity(await owner())).signature,
      (await shopIdentity(await owner())).values,
    );
    expect(again.changed).toEqual([]);
    expect((await query('select count(*)::int as n from audit_log'))[0]!.n).toBe(1);
  });

  it('fee, tax and the loyalty rule set here are the ones the server charges and pays with', async () => {
    await save({
      serviceFeeMinor: 300,
      taxRateBp: 1800,
      loyaltyEarnPerUnit: 2,
      loyaltyBlockPoints: 50,
      loyaltyBlockValueMinor: 400,
    });
    const customerId = await demoCustomerId(); // 250 points
    // 42.00 + 3.00 fee = 45.00, tax 18 % = 8.10 → 53.10
    expect(await quote([await burger()])).toMatchObject({
      subtotalMinor: 4200,
      feeMinor: 300,
      taxMinor: 810,
      totalMinor: 5310,
    });
    // 250 points → five blocks of 50, each worth 4.00
    expect(await quote([await burger()], { redeemPoints: 250, customerId })).toMatchObject({
      redeemedPoints: 250,
      pointsDiscountMinor: 2000,
    });

    await forceOpen();
    const { order } = await place([await burger()], { customerId });
    const front = await cashier();
    await acceptOrder(front, order.id);
    await markReady(await kitchen(), order.id);
    await completeOrder(front, order.id, order.pickupCode);
    await confirmPayment(front, order.id);
    expect((await orderRow(order.id)).points_awarded).toBe(84); // 42 whole shekels × 2
    expect((await shopInfo()).loyalty).toEqual({ earnPerUnit: 2, blockPoints: 50, blockValueMinor: 400 });
  });

  it('lets currency and time zone be chosen before the first order, and fixes them after it', async () => {
    await save({ currency: 'USD', timeZone: 'Europe/London' });
    expect((await shopInfo()).shop).toMatchObject({ currency: 'USD', timeZone: 'Europe/London' });
    await rejects(save({ currency: 'XXQ' }), 'currency_unknown', 400);
    await rejects(save({ timeZone: 'Mars/Olympus' }), 'timezone_unknown', 400);
    await save({ currency: 'ILS', timeZone: 'Asia/Jerusalem' });

    await forceOpen();
    await place([await burger()]);
    expect((await shopIdentity(await owner())).locked).toBe(true);
    await expect(save({ currency: 'USD' })).rejects.toMatchObject({
      code: 'locked_after_orders',
      status: 409,
      details: { fields: ['currency'] },
    });
    await expect(save({ timeZone: 'Europe/London', nameEn: 'Sneaked in' })).rejects.toMatchObject({
      code: 'locked_after_orders',
    });
    expect((await shopInfo()).shop).toMatchObject({
      currency: 'ILS',
      timeZone: 'Asia/Jerusalem',
      nameEn: 'Mawqid',
    }); // nothing was saved
    await save({ nameEn: 'Still editable' }); // everything else stays open
    expect((await shopInfo()).shop.nameEn).toBe('Still editable');
  });

  it('refuses an impossible preparation window and a form that is out of date', async () => {
    const boss = await owner();
    await rejects(save({ basePrepMin: 30, basePrepMax: 20 }), 'prep_range', 400);
    const first = await shopIdentity(boss);
    await saveIdentity(boss, first.signature, { ...seeded, nameEn: 'First save' });
    await rejects(
      saveIdentity(boss, first.signature, { ...seeded, nameEn: 'Second screen' }),
      'stale_identity',
      409,
    );
    expect((await shopInfo()).shop.nameEn).toBe('First save');
  });

  it('is for the owner alone', async () => {
    for (const who of [await manager(), await cashier(), await kitchen()]) {
      await rejects(shopIdentity(who), 'role_required', 403);
      await rejects(save({ nameEn: 'Taken over' }, Promise.resolve(who)), 'role_required', 403);
    }
    expect((await shopInfo()).shop.nameEn).toBe('Mawqid');
  });
});

describe('over HTTP', () => {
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

  it('validates every field, trims text, and answers a save with the fresh identity', async () => {
    const boss = await session('owner@mawqid.demo');
    const loaded = (await boss('GET', '/api/staff/identity')).body;
    const post = (values: Record<string, unknown>, signature = loaded.signature) =>
      boss('POST', '/api/staff/identity', { signature, values: { ...loaded.values, ...values } });

    for (const bad of [
      { nameAr: '' },
      { nameEn: 'x'.repeat(61) },
      { kind: 'bakery' },
      { currency: 'shekel' },
      { latitude: 91 },
      { longitude: -181 },
      { phone: 'call me' },
      { basePrepMin: 0 },
      { taxRateBp: 5001 },
      { serviceFeeMinor: -1 },
      { loyaltyBlockPoints: 0 },
      { loyaltyBlockValueMinor: 0 },
      { loyaltyEarnPerUnit: 1.5 },
    ]) {
      expect([Object.keys(bad)[0], (await post(bad)).status]).toEqual([Object.keys(bad)[0], 400]);
    }

    const saved = await post({ nameEn: '  Mawqid Grill  ', taglineEn: '   ', phone: '', currency: 'ils' });
    expect(saved.status).toBe(200);
    // Blank text becomes "not set": the tagline and the seeded phone number are cleared; "ils" is still ILS.
    expect(loaded.values.phone).not.toBeNull();
    expect(saved.body.changed.sort()).toEqual(['nameEn', 'phone', 'taglineEn']);
    expect(saved.body.identity.values).toMatchObject({
      nameEn: 'Mawqid Grill',
      taglineEn: null,
      phone: null,
      currency: 'ILS',
    });
    expect(saved.body.identity.signature).not.toBe(loaded.signature);
    expect((await post({ nameEn: 'Late' })).body.error.code).toBe('stale_identity');
    expect((await boss('GET', '/api/meta')).body.shop.nameEn).toBe('Mawqid Grill');

    expect((await (await session())('GET', '/api/staff/identity')).status).toBe(401);
    const lead = await session('manager@mawqid.demo');
    expect((await lead('GET', '/api/staff/identity')).body.error.code).toBe('role_required');
    expect(
      (await lead('POST', '/api/staff/identity', { signature: 'x', values: loaded.values })).status,
    ).toBe(403);
  });
});
