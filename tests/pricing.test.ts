import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { query } from '@/server/db';
import { estimate } from '@/server/eta';
import { cleanState, closeDb, demoCustomerId, line, quote, resetDb } from './helpers';

beforeAll(resetDb);
beforeEach(cleanState);
afterAll(closeDb);

const codes = (q: Awaited<ReturnType<typeof quote>>) => q.issues.map((i) => i.code);

describe('pricing a cart on the server', () => {
  it('adds option prices to the base price and multiplies by quantity', async () => {
    const q = await quote([
      await line('latte', 2, [
        'size:Large',
        'milk:Oat',
        'sugar:Regular',
        'coffee_extras:Extra espresso shot',
      ]),
      await line('mineral-water', 1),
    ]);
    expect(q.issues).toEqual([]);
    // 16.00 + 6.00 (large) + 4.00 (oat) + 4.00 (shot) = 30.00, twice; water 6.00
    expect(q.lines[0]).toMatchObject({ basePriceMinor: 1600, unitPriceMinor: 3000, lineTotalMinor: 6000 });
    expect(q).toMatchObject({
      subtotalMinor: 6600,
      totalMinor: 6600,
      feeMinor: 0,
      taxMinor: 0,
      currency: 'ILS',
    });
    // "Regular sugar" is the default and free: it is not listed as a choice.
    expect(q.lines[0]!.options.map((o) => o.nameEn)).toEqual(['Large', 'Oat', 'Extra espresso shot']);
  });

  it('applies fees and tax only when the shop has configured them', async () => {
    await query('update branches set service_fee_minor = 200, tax_rate_bp = 1800');
    const q = await quote([await line('mineral-water', 5)]);
    expect(q).toMatchObject({ subtotalMinor: 3000, feeMinor: 200, taxMinor: 576, totalMinor: 3776 });
  });

  it('reports each problem on the line it belongs to instead of failing', async () => {
    await query(`update products set is_available = false where slug = 'hummus'`);
    const q = await quote([
      await line('classic-burger', 1), // doneness is required
      await line('espresso', 1, [
        'sugar:Regular',
        'coffee_extras:Caramel',
        'coffee_extras:Vanilla',
        'coffee_extras:Whipped cream',
        'coffee_extras:Extra espresso shot',
      ]),
      await line('hummus', 1),
      await line('chocolate-cookie', 5),
      await line('chocolate-cookie', 2), // 7 in total: over the per-order limit of 6
      await line('mint-tea', 1, ['sugar:Regular', 'milk:Oat']), // tea has no milk group
      { productId: 99999, qty: 1, optionIds: [] },
    ]);
    expect(q.issues.map((i) => [i.line, i.code])).toEqual([
      [0, 'option_required'],
      [1, 'option_limit'],
      [2, 'product_unavailable'],
      [3, 'over_limit'],
      [4, 'over_limit'],
      [5, 'option_invalid'],
      [6, 'product_missing'],
    ]);
  });

  it('knows how many of a limited item are left', async () => {
    await query(`update products set stock_qty = 3, max_per_order = null where slug = 'chocolate-cookie'`);
    const q = await quote([await line('chocolate-cookie', 4)]);
    expect(q.issues).toEqual([expect.objectContaining({ code: 'out_of_stock', detail: { available: 3 } })]);
  });

  it('validates coupons against the subtotal', async () => {
    const small = await quote([await line('mineral-water', 1)], { couponCode: 'welcome10' });
    expect(codes(small)).toEqual(['coupon_min']);
    const ok = await quote([await line('classic-burger', 1, ['doneness:Medium'])], {
      couponCode: ' welcome10 ',
    });
    expect(ok).toMatchObject({ couponCode: 'WELCOME10', couponDiscountMinor: 420, totalMinor: 3780 });
    expect(
      codes(
        await quote([await line('latte', 1, ['size:Small', 'milk:Whole', 'sugar:Regular'])], {
          couponCode: 'NOPE',
        }),
      ),
    ).toEqual(['coupon_invalid']);
  });

  it('redeems points in whole blocks, only for an account that has them', async () => {
    const burger = [await line('classic-burger', 1, ['doneness:Medium'])];
    expect(codes(await quote(burger, { redeemPoints: 100 }))).toEqual(['points_requires_account']);

    const customerId = await demoCustomerId(); // 250 points; 100 points = 5.00
    const q = await quote(burger, { redeemPoints: 250, customerId });
    expect(q).toMatchObject({ redeemedPoints: 200, pointsDiscountMinor: 1000, totalMinor: 3200 });
    expect(codes(await quote(burger, { redeemPoints: 300, customerId }))).toEqual(['points_insufficient']);

    // Never more points than the order is worth.
    const tea = await quote([await line('mint-tea', 1, ['sugar:Regular'])], {
      redeemPoints: 200,
      customerId,
    });
    expect(tea).toMatchObject({ redeemedPoints: 100, pointsDiscountMinor: 500, totalMinor: 300 });
  });
});

describe('preparation-time estimate', () => {
  const base = { capacity: { kitchen: 3, bar: 2 }, queue: {}, baseMin: 10, baseMax: 15 };

  it('promises the usual 10–15 minutes for an ordinary order', () => {
    const eta = estimate({
      ...base,
      items: [{ stationCode: 'bar', prepMinutes: 4, qty: 1, optionCount: 2 }],
    });
    expect(eta).toMatchObject({ minMinutes: 10, maxMinutes: 15, reason: 'baseline' });
  });

  it('treats stations as parallel: a burger and a latte take as long as the burger', () => {
    const burger = { stationCode: 'kitchen', prepMinutes: 12, qty: 1, optionCount: 0 };
    const latte = { stationCode: 'bar', prepMinutes: 4, qty: 1, optionCount: 0 };
    const alone = estimate({ ...base, items: [burger] });
    const both = estimate({ ...base, items: [burger, latte] });
    expect(both.minMinutes).toBe(alone.minMinutes);
    expect(both.minMinutes).toBeLessThan(12 + 4 + 2);
  });

  it('goes beyond 15 minutes for a large order and says why', () => {
    const eta = estimate({
      ...base,
      items: [
        { stationCode: 'kitchen', prepMinutes: 12, qty: 6, optionCount: 2 },
        { stationCode: 'kitchen', prepMinutes: 15, qty: 4, optionCount: 1 },
      ],
    });
    expect(eta.reason).toBe('large_order');
    expect(eta.minMinutes).toBeGreaterThan(15);
    expect(eta.maxMinutes).toBeGreaterThan(eta.minMinutes);
  });

  it('pushes the estimate back when the station is already busy', () => {
    const item = { stationCode: 'kitchen', prepMinutes: 10, qty: 1, optionCount: 0 };
    const quiet = estimate({ ...base, items: [item] });
    const busy = estimate({ ...base, queue: { kitchen: 45 }, items: [item] });
    expect(busy.reason).toBe('busy');
    expect(busy.minMinutes).toBeGreaterThan(quiet.minMinutes);
    expect(busy.stations[0]).toMatchObject({ code: 'kitchen', queueMinutes: 15 });
  });
});
