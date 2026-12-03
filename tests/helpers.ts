import { randomUUID } from 'node:crypto';
import type { CartLineInput } from '@/shared/types';
import { pool, query } from '@/server/db';
import { dropAll, migrate } from '@/server/migrate';
import { placeOrder, type PlaceOrderInput, type StaffCtx } from '@/server/orders';
import { quoteCart } from '@/server/pricing';
import { DEMO_CUSTOMER, PRODUCTS, seed } from '@/server/seed';
import { branchById } from '@/server/shop';

export const PASSWORD = 'correct-horse-battery';
export const BRANCH = 1;

/** Fresh schema + demo shop for a test file. */
export async function resetDb() {
  await dropAll();
  await migrate();
  await seed({ password: PASSWORD });
}

/** Put everything a test may have changed back to the seeded state. */
export async function cleanState() {
  await query(
    `truncate order_events, order_items, orders, loyalty_ledger, audit_log, hours_overrides, hours_exceptions,
              otp_codes, customer_sessions, staff_sessions restart identity cascade`,
  );
  await query(`delete from customers where phone <> $1`, [DEMO_CUSTOMER.phone]);
  await query('update loyalty_accounts set balance = $1, reserved = 0', [DEMO_CUSTOMER.points]);
  await query(
    `insert into loyalty_ledger (customer_id, kind, points, note)
     select id, 'adjust', $1, 'Demo opening balance' from customers`,
    [DEMO_CUSTOMER.points],
  );
  await query('update coupons set used_count = 0, is_active = true, max_uses = null');
  await query(
    `update branches set accepting_orders = true, paused_reason = null, paused_until = null, order_seq = 1000,
                         service_fee_minor = 0, tax_rate_bp = 0 where id = $1`,
    [BRANCH],
  );
  await query('delete from staff_memberships where branch_id <> $1', [BRANCH]);
  await query('delete from branches where id <> $1', [BRANCH]);
  for (const p of PRODUCTS) {
    await query(
      `update products set is_available = true, price_minor = $2, name_ar = $3, name_en = $4, stock_qty = $5
        where slug = $1`,
      [p.slug, p.price, p.name[0], p.name[1], p.stock ?? null],
    );
  }
  await query('update options set is_available = true');
}

export async function closeDb() {
  await pool.end();
}

/** Keep the shop open for the next two hours whatever time the suite runs at. */
export async function forceOpen() {
  await query(
    `insert into hours_overrides (branch_id, mode, until, reason) values ($1, 'open', now() + interval '2 hours', 'test run')`,
    [BRANCH],
  );
}

let cache: { products: Map<string, number>; options: Map<string, number> } | undefined;
async function catalogue() {
  if (!cache) {
    const products = await query<{ slug: string; id: number }>('select slug, id from products');
    const options = await query<{ key: string; id: number }>(
      `select g.code || ':' || o.name_en as key, o.id from options o join option_groups g on g.id = o.group_id`,
    );
    cache = {
      products: new Map(products.map((p) => [p.slug, p.id])),
      options: new Map(options.map((o) => [o.key, o.id])),
    };
  }
  return cache;
}
export const resetCatalogueCache = () => (cache = undefined);

export async function productId(slug: string) {
  const id = (await catalogue()).products.get(slug);
  if (!id) throw new Error(`unknown product ${slug}`);
  return id;
}

/** `line('latte', 2, ['size:Large', 'milk:Oat', 'sugar:Regular'])` */
export async function line(
  slug: string,
  qty = 1,
  options: string[] = [],
  note?: string,
): Promise<CartLineInput> {
  const c = await catalogue();
  return {
    productId: await productId(slug),
    qty,
    optionIds: options.map((key) => {
      const id = c.options.get(key);
      if (!id) throw new Error(`unknown option ${key}`);
      return id;
    }),
    note,
  };
}

export const quote = async (lines: CartLineInput[], opts: Parameters<typeof quoteCart>[3] = {}) =>
  quoteCart(pool, await branchById(BRANCH), lines, opts);

/** Place an order the way the checkout does: quote first, then send the total that was shown. */
export async function place(lines: CartLineInput[], overrides: Partial<PlaceOrderInput> = {}) {
  const q = await quote(lines, {
    couponCode: overrides.couponCode,
    redeemPoints: overrides.redeemPoints,
    customerId: overrides.customerId,
  });
  return placeOrder({
    lines,
    contactName: 'Test Guest',
    contactPhone: '+972500000099',
    expectedTotalMinor: q.totalMinor,
    idempotencyKey: randomUUID(),
    locale: 'en',
    guestId: randomUUID(),
    branchId: BRANCH,
    ...overrides,
  });
}

export async function staff(email: string): Promise<StaffCtx> {
  const [row] = await query<{
    user_id: number;
    branch_id: number;
    role: StaffCtx['role'];
    station_code: string | null;
  }>(
    `select m.user_id, m.branch_id, m.role, m.station_code
       from staff_memberships m join users u on u.id = m.user_id where u.email = $1`,
    [email],
  );
  if (!row) throw new Error(`no staff ${email}`);
  return { userId: row.user_id, branchId: row.branch_id, role: row.role, stationCode: row.station_code };
}
export const cashier = () => staff('cashier@mawqid.demo');
export const manager = () => staff('manager@mawqid.demo');
export const kitchen = () => staff('kitchen@mawqid.demo');
export const bar = () => staff('bar@mawqid.demo');

export async function demoCustomerId() {
  const [row] = await query<{ id: number }>('select id from customers where phone = $1', [
    DEMO_CUSTOMER.phone,
  ]);
  return row!.id;
}

export const orderRow = async (id: number) => (await query('select * from orders where id = $1', [id]))[0]!;
