import type { Db } from './db';
import { one } from './db';
import { conflict } from './errors';

/**
 * Loyalty wallet. Invariants enforced by the database:
 *   0 <= reserved <= balance, and at most one ledger row of each kind per order.
 * The ledger's points always add up to (balance - reserved): what the customer can spend.
 */

async function ledger(
  db: Db,
  customerId: number,
  orderId: number | null,
  kind: string,
  points: number,
  note: string,
) {
  // Returns false when this (order, kind) was already recorded: the caller must then do nothing.
  const row = await one(
    `insert into loyalty_ledger (customer_id, order_id, kind, points, note)
     values ($1, $2, $3, $4, $5)
     on conflict (order_id, kind) where order_id is not null do nothing
     returning id`,
    [customerId, orderId, kind, points, note],
    db,
  );
  return Boolean(row);
}

/** Hold points for an order being placed. Locks the wallet so two orders cannot spend the same points. */
export async function reservePoints(db: Db, customerId: number, orderId: number, points: number) {
  if (points <= 0) return;
  const account = await one<{ balance: number; reserved: number }>(
    'select balance, reserved from loyalty_accounts where customer_id = $1 for update',
    [customerId],
    db,
  );
  const spendable = (account?.balance ?? 0) - (account?.reserved ?? 0);
  if (spendable < points) {
    throw conflict('points_insufficient', 'Not enough points.', { available: spendable });
  }
  if (await ledger(db, customerId, orderId, 'reserve', -points, 'Held for an order')) {
    await db.query('update loyalty_accounts set reserved = reserved + $2 where customer_id = $1', [
      customerId,
      points,
    ]);
  }
}

/** The order was handed over: the held points are spent for good. */
export async function commitPoints(db: Db, customerId: number, orderId: number, points: number) {
  if (points <= 0) return;
  if (await ledger(db, customerId, orderId, 'commit', 0, `Spent ${points} points`)) {
    await db.query(
      'update loyalty_accounts set balance = balance - $2, reserved = reserved - $2 where customer_id = $1',
      [customerId, points],
    );
  }
}

/** The order was rejected or cancelled: give the held points back. */
export async function releasePoints(db: Db, customerId: number, orderId: number, points: number) {
  if (points <= 0) return;
  if (await ledger(db, customerId, orderId, 'release', points, 'Returned: order did not go through')) {
    await db.query('update loyalty_accounts set reserved = reserved - $2 where customer_id = $1', [
      customerId,
      points,
    ]);
  }
}

/**
 * Grant points for an order — once, and only when it is both handed over and
 * paid. Call it after either event; whichever comes second triggers the grant,
 * and the unique ledger row makes a repeat call a no-op.
 */
export async function awardPointsIfDue(db: Db, orderId: number): Promise<number | null> {
  const order = await one<{
    customer_id: number | null;
    status: string;
    payment_status: string;
    points_awarded: number | null;
    subtotal_minor: number;
    coupon_discount_minor: number;
    points_discount_minor: number;
    earn: number;
  }>(
    `select o.customer_id, o.status, o.payment_status, o.points_awarded, o.subtotal_minor,
            o.coupon_discount_minor, o.points_discount_minor, b.loyalty_earn_per_unit as earn
       from orders o join branches b on b.id = o.branch_id
      where o.id = $1
      for update of o`,
    [orderId],
    db,
  );
  if (!order?.customer_id || order.status !== 'completed' || order.payment_status !== 'paid') return null;
  if (order.points_awarded !== null) return null;

  // Declared rule: points are earned on what was paid for the items — after
  // coupon and points discounts, before fees and tax — per whole currency unit.
  const eligibleMinor = order.subtotal_minor - order.coupon_discount_minor - order.points_discount_minor;
  const points = Math.floor(eligibleMinor / 100) * order.earn;

  if (!(await ledger(db, order.customer_id, orderId, 'earn', points, 'Earned on a completed, paid order')))
    return null;
  await db.query(
    `insert into loyalty_accounts (customer_id, balance) values ($1, $2)
     on conflict (customer_id) do update set balance = loyalty_accounts.balance + excluded.balance`,
    [order.customer_id, points],
  );
  await db.query('update orders set points_awarded = $2 where id = $1', [orderId, points]);
  return points;
}
