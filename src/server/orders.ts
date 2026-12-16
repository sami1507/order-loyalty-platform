import { createHash } from 'node:crypto';
import type pg from 'pg';
import type {
  CartLineInput,
  Locale,
  OrderEventView,
  OrderStatus,
  OrderView,
  StaffOrder,
  StaffRole,
  TrackedOrder,
} from '@/shared/types';
import { config } from './config';
import { notifyOrder, one, query, readAs, tx, type Claims, type Db } from './db';
import { badRequest, conflict, forbidden, notFound } from './errors';
import { estimate, stationLoad } from './eta';
import { awardPointsIfDue, commitPoints, releasePoints, reservePoints } from './loyalty';
import { quoteCart } from './pricing';
import { digest, newToken, numericCode } from './security';
import { branchById, openState } from './shop';

// ------------------------------------------------------------------ views ---

interface OrderRow {
  id: number;
  branch_id: number;
  code: string;
  status: OrderStatus;
  payment_status: OrderView['paymentStatus'];
  payment_method: OrderView['paymentMethod'];
  rating: number | null;
  currency: string;
  subtotal_minor: number;
  coupon_code: string | null;
  coupon_discount_minor: number;
  redeemed_points: number;
  points_discount_minor: number;
  fee_minor: number;
  tax_minor: number;
  total_minor: number;
  note: string | null;
  eta_min_minutes: number;
  eta_max_minutes: number;
  eta_basis: { reason?: OrderView['etaReason'] };
  eta_from: Date | null;
  eta_to: Date | null;
  placed_at: Date;
  accepted_at: Date | null;
  preparing_at: Date | null;
  ready_at: Date | null;
  closed_at: Date | null;
  closed_reason: string | null;
  arrived_at: Date | null;
  points_awarded: number | null;
  contact_name: string;
  contact_phone: string;
  pickup_code: string;
  customer_id: number | null;
  items: OrderView['items'];
}

const ORDER_SQL = `
  select o.*,
         (select coalesce(json_agg(json_build_object(
                   'id', i.id, 'productId', i.product_id, 'optionIds', i.option_ids, 'nameAr', i.name_ar, 'nameEn', i.name_en, 'qty', i.qty,
                   'stationCode', i.station_code, 'unitPriceMinor', i.unit_price_minor,
                   'lineTotalMinor', i.line_total_minor, 'options', i.options, 'note', i.note,
                   'readyAt', i.ready_at) order by i.id), '[]')
            from order_items i where i.order_id = o.id) as items
    from orders o`;

const iso = (d: Date | null) => d?.toISOString() ?? null;

function toView(r: OrderRow): OrderView {
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    paymentStatus: r.payment_status,
    paymentMethod: r.payment_method,
    rating: r.rating,
    currency: r.currency,
    subtotalMinor: r.subtotal_minor,
    couponCode: r.coupon_code,
    couponDiscountMinor: r.coupon_discount_minor,
    redeemedPoints: r.redeemed_points,
    pointsDiscountMinor: r.points_discount_minor,
    feeMinor: r.fee_minor,
    taxMinor: r.tax_minor,
    totalMinor: r.total_minor,
    note: r.note,
    etaMinMinutes: r.eta_min_minutes,
    etaMaxMinutes: r.eta_max_minutes,
    etaReason: r.eta_basis.reason ?? 'baseline',
    etaFrom: iso(r.eta_from),
    etaTo: iso(r.eta_to),
    placedAt: r.placed_at.toISOString(),
    acceptedAt: iso(r.accepted_at),
    preparingAt: iso(r.preparing_at),
    readyAt: iso(r.ready_at),
    closedAt: iso(r.closed_at),
    closedReason: r.closed_reason,
    arrivedAt: iso(r.arrived_at),
    pointsAwarded: r.points_awarded,
    contactName: r.contact_name,
    items: r.items,
  };
}
const toTracked = (r: OrderRow): TrackedOrder => ({
  ...toView(r),
  pickupCode: r.pickup_code,
  hasAccount: r.customer_id !== null,
  serverTime: new Date().toISOString(),
});
const toStaff = (r: OrderRow): StaffOrder => ({
  ...toView(r),
  contactPhone: r.contact_phone,
  isMember: r.customer_id !== null,
});

async function addEvent(
  db: Db,
  orderId: number,
  kind: string,
  actor: { type: 'customer' | 'staff' | 'system'; id?: number | null },
  note: string | null = null,
  meta: Record<string, unknown> = {},
) {
  await db.query(
    `insert into order_events (order_id, kind, actor_type, actor_id, note, meta) values ($1, $2, $3, $4, $5, $6)`,
    [orderId, kind, actor.type, actor.id ?? null, note, JSON.stringify(meta)],
  );
}

// -------------------------------------------------------------- placement ---

export interface PlaceOrderInput {
  lines: CartLineInput[];
  contactName: string;
  contactPhone: string;
  note?: string | null;
  couponCode?: string | null;
  redeemPoints?: number;
  /** The total the customer saw. If the server's differs, nothing is saved. */
  expectedTotalMinor: number;
  /** Random key the browser made for this checkout attempt; retried requests reuse it. */
  idempotencyKey: string;
  locale: Locale;
  customerId?: number | null;
  guestId: string;
  branchId: number;
}

/** The tracking secret is derived, so a retried request gets the same link without it being stored. */
const trackingToken = (rawKey: string, salt: string) =>
  createHash('sha256').update(`${rawKey}:${salt}`).digest('base64url').slice(0, 32);

export async function placeOrder(input: PlaceOrderInput) {
  if (input.lines.length === 0) throw badRequest('empty_cart', 'The cart is empty.');
  const keyDigest = digest(input.idempotencyKey);

  const result = await tx(async (db) => {
    // Locking the branch row puts placements for a branch in a single file:
    // order numbers stay gapless and a double-click cannot create two orders.
    const branch = await branchById(input.branchId, db, true);

    const existing = await one<{ id: number; token_salt: string }>(
      'select id, token_salt from orders where branch_id = $1 and idempotency_key = $2',
      [branch.id, keyDigest],
      db,
    );
    if (existing) return { id: existing.id, salt: existing.token_salt, replayed: true };

    // Opening hours are checked again here, on the server clock, whatever the page showed.
    const state = await openState(branch, db);
    if (!state.isOpen) {
      throw conflict('shop_closed', 'The shop is closed right now.', { opensAt: state.opensAt });
    }
    if (!state.acceptingOrders) {
      throw conflict('orders_paused', 'The shop is not taking new orders right now.', {
        reason: state.pausedReason,
      });
    }

    const quote = await quoteCart(db, branch, input.lines, {
      couponCode: input.couponCode,
      redeemPoints: input.redeemPoints,
      customerId: input.customerId,
    });
    if (quote.issues.length > 0) {
      throw conflict('cart_changed', 'Some items in your cart changed.', { issues: quote.issues, quote });
    }
    if (quote.totalMinor !== input.expectedTotalMinor) {
      throw conflict('price_changed', 'The total changed since you last saw it.', { quote });
    }

    // Limited stock: an atomic check-and-decrement per product. With two
    // customers after the last piece, exactly one of these updates finds a row.
    const perProduct = new Map<number, number>();
    for (const l of quote.lines) perProduct.set(l.productId, (perProduct.get(l.productId) ?? 0) + l.qty);
    for (const [productId, qty] of perProduct) {
      const res = await db.query(
        `update products
            set stock_qty = stock_qty - $2, updated_at = now(),
                -- only a product with counted stock actually changes here
                version = version + (stock_qty is not null)::int
          where id = $1 and (stock_qty is null or stock_qty >= $2)`,
        [productId, qty],
      );
      if (res.rowCount === 0) {
        throw conflict('cart_changed', 'An item just sold out.', {
          issues: [{ code: 'out_of_stock', productId }],
        });
      }
    }

    let couponId: number | null = null;
    if (quote.couponCode) {
      const coupon = await one<{ id: number }>(
        `update coupons set used_count = used_count + 1
          where shop_id = $1 and code = $2 and (max_uses is null or used_count < max_uses)
          returning id`,
        [branch.shop_id, quote.couponCode],
        db,
      );
      if (!coupon)
        throw conflict('cart_changed', 'The coupon is no longer valid.', {
          issues: [{ code: 'coupon_invalid' }],
        });
      couponId = coupon.id;
    }

    const seq = await one<{ order_seq: number }>(
      'update branches set order_seq = order_seq + 1 where id = $1 returning order_seq',
      [branch.id],
      db,
    );
    const number = seq!.order_seq;
    const salt = newToken(12);
    const token = trackingToken(input.idempotencyKey, salt);

    const order = await one<{ id: number }>(
      `insert into orders
         (branch_id, number, code, tracking_token_hash, token_salt, pickup_code, customer_id, guest_id,
          contact_name, contact_phone, locale, currency, subtotal_minor, coupon_id, coupon_code,
          coupon_discount_minor, redeemed_points, points_discount_minor, fee_minor, tax_minor, total_minor,
          note, eta_min_minutes, eta_max_minutes, eta_basis, idempotency_key)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
               $21, $22, $23, $24, $25, $26)
       returning id`,
      [
        branch.id,
        number,
        `${config.orderPrefix}${number}`,
        digest(token),
        salt,
        numericCode(4),
        input.customerId ?? null,
        input.guestId,
        input.contactName,
        input.contactPhone,
        input.locale,
        quote.currency,
        quote.subtotalMinor,
        couponId,
        quote.couponCode,
        quote.couponDiscountMinor,
        quote.redeemedPoints,
        quote.pointsDiscountMinor,
        quote.feeMinor,
        quote.taxMinor,
        quote.totalMinor,
        input.note?.trim() || null,
        quote.eta.minMinutes,
        quote.eta.maxMinutes,
        JSON.stringify(quote.eta),
        keyDigest,
      ],
      db,
    );
    for (const l of quote.lines) {
      // A snapshot: later edits to the product never rewrite what was ordered.
      await db.query(
        `insert into order_items (order_id, product_id, station_code, name_ar, name_en, base_price_minor,
                                  unit_price_minor, qty, line_total_minor, options, note, prep_minutes,
                                  option_ids)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          order!.id,
          l.productId,
          l.stationCode,
          l.nameAr,
          l.nameEn,
          l.basePriceMinor,
          l.unitPriceMinor,
          l.qty,
          l.lineTotalMinor,
          JSON.stringify(l.options),
          l.note,
          l.prepMinutes,
          l.optionIds,
        ],
      );
    }
    if (input.customerId && quote.redeemedPoints > 0) {
      await reservePoints(db, input.customerId, order!.id, quote.redeemedPoints);
    }
    await addEvent(db, order!.id, 'placed', { type: 'customer', id: input.customerId });
    await notifyOrder(db, branch.id, order!.id, 'placed');
    return { id: order!.id, salt, replayed: false };
  });

  return {
    order: await loadTracked(result.id),
    trackingToken: trackingToken(input.idempotencyKey, result.salt),
    replayed: result.replayed,
  };
}

// --------------------------------------------------------- customer side ---

async function loadTracked(orderId: number): Promise<TrackedOrder> {
  const row = await one<OrderRow>(`${ORDER_SQL} where o.id = $1`, [orderId]);
  if (!row) throw notFound('Order');
  return toTracked(row);
}

/** Resolve a tracking secret to an order id. The public order number alone opens nothing. */
export async function orderIdForToken(token: string): Promise<number> {
  const row = await one<{ id: number }>('select id from orders where tracking_token_hash = $1', [
    digest(token),
  ]);
  if (!row) throw notFound('Order');
  return row.id;
}

/** Read an order as the customer: row-level security decides whether it exists for these claims. */
export async function trackedOrder(claims: Claims, orderId: number): Promise<TrackedOrder> {
  const row = await readAs(claims, (db) => one<OrderRow>(`${ORDER_SQL} where o.id = $1`, [orderId], db));
  if (!row) throw notFound('Order');
  return toTracked(row);
}

/** The orders this customer or this browser placed, newest first (row-level security does the filtering). */
export async function myOrders(claims: Claims): Promise<TrackedOrder[]> {
  if (!claims.customerId && !claims.guestId) return [];
  const rows = await readAs(claims, (db) =>
    query<OrderRow>(`${ORDER_SQL} order by o.placed_at desc limit 30`, [], db),
  );
  return rows.map(toTracked);
}

/** A limited projection of recent customer events. Never expose staff notes or contact details. */
export async function notifications(claims: Claims) {
  if (!claims.customerId && !claims.guestId) return [];
  return readAs(claims, async (db) =>
    query<{ id: number; orderId: number; code: string; kind: string; at: Date }>(
      `select e.id, e.order_id as "orderId",o.code,e.kind,e.created_at as at
     from order_events e join orders o on o.id=e.order_id
     where e.kind in ('placed','accepted','preparing','ready','completed','cancelled','rejected','paid','eta_changed')
     order by e.id desc limit 50`,
      [],
      db,
    ),
  );
}

// The tracking capability or owner session has already been checked in resolveOrder.
export async function rateOrder(orderId: number, stars: number) {
  await tx(async (db) => {
    const order = await lockOrder(db, orderId);
    requireStatus(order, ['completed']);
    if (order.rating === stars) return;
    if (order.rating !== null) throw conflict('already_rated', 'This order was already rated.');
    await db.query('update orders set rating=$2 where id=$1', [orderId, stars]);
    await addEvent(db, orderId, 'rated', { type: 'customer' }, null, { stars });
  });
}

export async function simulatePayment(orderId: number, approve: boolean) {
  if (!config.isSandbox) throw forbidden('sandbox_only', 'Only test orders can be simulated.');
  await tx(async (db) => {
    const order = await lockOrder(db, orderId);
    if (!order.code.startsWith('TEST-'))
      throw forbidden('sandbox_only', 'Only test orders can be simulated.');
    requireStatus(order, ['pending', 'accepted', 'preparing', 'ready', 'completed']);
    if (order.payment_status !== 'unpaid') {
      if (order.payment_method === 'simulated' && approve) return;
      throw conflict('already_paid', 'This order was already paid.');
    }
    if (!approve) {
      await addEvent(db, orderId, 'simulation_declined', { type: 'system' });
      return;
    }
    await db.query(
      "update orders set payment_status='paid',payment_method='simulated',paid_at=now() where id=$1",
      [orderId],
    );
    await addEvent(db, orderId, 'paid', { type: 'system' }, null, { simulated: true });
    const points = await awardPointsIfDue(db, orderId);
    if (points !== null) await addEvent(db, orderId, 'points_awarded', { type: 'system' }, null, { points });
    await notifyOrder(db, order.branch_id, orderId, 'paid');
  });
}

/** "I'm here": tells the counter, changes nothing about preparation. */
export async function markArrived(orderId: number): Promise<void> {
  await tx(async (db) => {
    const order = await one<{ branch_id: number; status: OrderStatus; arrived_at: Date | null }>(
      'select branch_id, status, arrived_at from orders where id = $1 for update',
      [orderId],
      db,
    );
    if (!order) throw notFound('Order');
    if (!['pending', 'accepted', 'preparing', 'ready'].includes(order.status)) {
      throw conflict('order_closed', 'This order is already closed.');
    }
    if (order.arrived_at) return; // tapping twice is fine
    await db.query('update orders set arrived_at = now() where id = $1', [orderId]);
    await addEvent(db, orderId, 'arrived', { type: 'customer' });
    await notifyOrder(db, order.branch_id, orderId, 'arrived');
  });
}

/** Customers may cancel on their own only while the shop has not accepted yet. */
export async function cancelByCustomer(orderId: number): Promise<void> {
  await tx(async (db) => {
    const order = await lockOrder(db, orderId);
    if (order.status !== 'pending') {
      throw conflict(
        'cancel_needs_staff',
        'The shop already accepted this order; ask a staff member to cancel it.',
      );
    }
    await closeOrder(db, order, 'cancelled', 'customer', { type: 'customer', id: order.customer_id });
  });
}

// ------------------------------------------------------------ staff side ---

export interface StaffCtx {
  userId: number;
  branchId: number;
  role: StaffRole;
  stationCode: string | null;
}
const FRONT: StaffRole[] = ['owner', 'manager', 'cashier'];
const LEADS: StaffRole[] = ['owner', 'manager'];

function requireRole(staff: StaffCtx, allowed: StaffRole[]) {
  if (!allowed.includes(staff.role)) {
    throw forbidden('role_required', 'Your role does not allow this action.');
  }
}

interface LockedOrder {
  rating: number | null;
  code: string;
  payment_method: OrderView['paymentMethod'];
  id: number;
  branch_id: number;
  status: OrderStatus;
  payment_status: string;
  customer_id: number | null;
  redeemed_points: number;
  coupon_id: number | null;
  pickup_code: string;
  eta_min_minutes: number;
  eta_max_minutes: number;
  eta_from: Date | null;
  eta_to: Date | null;
}

async function lockOrder(db: Db, orderId: number, staff?: StaffCtx): Promise<LockedOrder> {
  const order = await one<LockedOrder>('select * from orders where id = $1 for update', [orderId], db);
  // An order of another branch does not exist as far as this staff member is concerned.
  if (!order || (staff && order.branch_id !== staff.branchId)) throw notFound('Order');
  return order;
}

function requireStatus(order: LockedOrder, allowed: OrderStatus[]) {
  if (!allowed.includes(order.status)) {
    throw conflict('invalid_transition', `This cannot be done while the order is ${order.status}.`, {
      status: order.status,
    });
  }
}

/** Reject / cancel: close the order and undo what placing it reserved. */
async function closeOrder(
  db: Db,
  order: LockedOrder,
  status: 'rejected' | 'cancelled',
  reason: string,
  actor: { type: 'customer' | 'staff'; id?: number | null },
) {
  await db.query('update orders set status = $2, closed_at = now(), closed_reason = $3 where id = $1', [
    order.id,
    status,
    reason,
  ]);
  // Nothing was cooked yet: put limited items back on the shelf.
  if (order.status === 'pending' || order.status === 'accepted') {
    await db.query(
      `update products p set stock_qty = p.stock_qty + i.qty, version = p.version + 1
         from (select product_id, sum(qty) as qty from order_items where order_id = $1 group by product_id) i
        where p.id = i.product_id and p.stock_qty is not null`,
      [order.id],
    );
  }
  if (order.coupon_id) {
    await db.query('update coupons set used_count = greatest(used_count - 1, 0) where id = $1', [
      order.coupon_id,
    ]);
  }
  if (order.customer_id) await releasePoints(db, order.customer_id, order.id, order.redeemed_points);
  if (order.payment_status === 'paid') {
    await db.query(`update orders set payment_status = 'refunded' where id = $1`, [order.id]);
  }
  await addEvent(db, order.id, status, actor, reason);
  await notifyOrder(db, order.branch_id, order.id, status);
}

async function audit(
  db: Db,
  staff: StaffCtx,
  action: string,
  orderId: number,
  reason: string | null,
  before: unknown,
  after: unknown,
) {
  await db.query(
    `insert into audit_log (branch_id, user_id, action, entity, entity_id, reason, before, after)
     values ($1, $2, $3, 'order', $4, $5, $6, $7)`,
    [staff.branchId, staff.userId, action, orderId, reason, JSON.stringify(before), JSON.stringify(after)],
  );
}

export async function acceptOrder(staff: StaffCtx, orderId: number) {
  requireRole(staff, FRONT);
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    requireStatus(order, ['pending']);
    // Re-estimate against the kitchen as it is now, then promise absolute times.
    const branch = await branchById(order.branch_id, db);
    const items = await query<{
      station_code: string;
      prep_minutes: number;
      qty: number;
      options: unknown[];
    }>('select station_code, prep_minutes, qty, options from order_items where order_id = $1', [orderId], db);
    const eta = estimate({
      items: items.map((i) => ({
        stationCode: i.station_code,
        prepMinutes: i.prep_minutes,
        qty: i.qty,
        optionCount: i.options.length,
      })),
      ...(await stationLoad(db, order.branch_id, orderId)),
      baseMin: branch.base_prep_min,
      baseMax: branch.base_prep_max,
    });
    await db.query(
      `update orders
          set status = 'accepted', accepted_at = now(), eta_min_minutes = $2, eta_max_minutes = $3, eta_basis = $4,
              eta_from = now() + make_interval(mins => $2), eta_to = now() + make_interval(mins => $3)
        where id = $1`,
      [orderId, eta.minMinutes, eta.maxMinutes, JSON.stringify(eta)],
    );
    await addEvent(db, orderId, 'accepted', { type: 'staff', id: staff.userId }, null, { eta });
    await notifyOrder(db, order.branch_id, orderId, 'accepted');
  });
}

export async function rejectOrder(staff: StaffCtx, orderId: number, reason: string) {
  requireRole(staff, FRONT);
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    requireStatus(order, ['pending']);
    await closeOrder(db, order, 'rejected', reason, { type: 'staff', id: staff.userId });
  });
}

/** Cancelling an accepted order is a lead's decision and always carries a reason. */
export async function cancelOrder(staff: StaffCtx, orderId: number, reason: string) {
  requireRole(staff, LEADS);
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    requireStatus(order, ['accepted', 'preparing', 'ready']);
    await closeOrder(db, order, 'cancelled', reason, { type: 'staff', id: staff.userId });
    await audit(
      db,
      staff,
      'order.cancel',
      orderId,
      reason,
      { status: order.status },
      { status: 'cancelled' },
    );
  });
}

export async function startOrder(staff: StaffCtx, orderId: number) {
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    requireStatus(order, ['accepted']);
    await db.query(`update orders set status = 'preparing', preparing_at = now() where id = $1`, [orderId]);
    await addEvent(db, orderId, 'preparing', { type: 'staff', id: staff.userId });
    await notifyOrder(db, order.branch_id, orderId, 'preparing');
  });
}

/**
 * "Ready". Prep staff finish their own station; the order becomes ready when
 * the last station does. Front staff can only declare the whole order ready if
 * every station has finished — or with a recorded override reason.
 */
export async function markReady(staff: StaffCtx, orderId: number, overrideReason?: string | null) {
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    requireStatus(order, ['accepted', 'preparing']);

    if (staff.role === 'prep') {
      const res = await db.query(
        'update order_items set ready_at = now() where order_id = $1 and station_code = $2 and ready_at is null',
        [orderId, staff.stationCode],
      );
      if (res.rowCount === 0)
        throw conflict('nothing_to_mark', 'Nothing is waiting at your station for this order.');
      await addEvent(db, orderId, 'station_ready', { type: 'staff', id: staff.userId }, null, {
        station: staff.stationCode,
      });
    } else {
      const waiting = await query<{ station_code: string }>(
        'select distinct station_code from order_items where order_id = $1 and ready_at is null',
        [orderId],
        db,
      );
      if (waiting.length > 0 && !overrideReason) {
        throw conflict('items_not_ready', 'Some stations have not finished this order.', {
          stations: waiting.map((w) => w.station_code),
        });
      }
      if (waiting.length > 0) {
        requireRole(staff, FRONT);
        await db.query('update order_items set ready_at = now() where order_id = $1 and ready_at is null', [
          orderId,
        ]);
        await audit(
          db,
          staff,
          'order.ready_override',
          orderId,
          overrideReason!,
          { waiting: waiting.map((w) => w.station_code) },
          null,
        );
      }
    }

    const left = await one<{ n: number }>(
      'select count(*) as n from order_items where order_id = $1 and ready_at is null',
      [orderId],
      db,
    );
    if (left!.n === 0) {
      await db.query(
        `update orders set status = 'ready', ready_at = now(), preparing_at = coalesce(preparing_at, now()) where id = $1`,
        [orderId],
      );
      await addEvent(db, orderId, 'ready', { type: 'staff', id: staff.userId }, overrideReason ?? null);
      await notifyOrder(db, order.branch_id, orderId, 'ready');
    } else {
      if (order.status === 'accepted') {
        await db.query(`update orders set status = 'preparing', preparing_at = now() where id = $1`, [
          orderId,
        ]);
      }
      await notifyOrder(db, order.branch_id, orderId, 'station_ready');
    }
  });
}

/** Hand the order over after matching the customer's pickup code. */
export async function completeOrder(
  staff: StaffCtx,
  orderId: number,
  pickupCode: string | null,
  overrideReason?: string | null,
) {
  requireRole(staff, FRONT);
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    requireStatus(order, ['ready']);
    if (pickupCode !== order.pickup_code) {
      if (!overrideReason) throw conflict('wrong_pickup_code', 'The pickup code does not match.');
      requireRole(staff, LEADS);
      await audit(db, staff, 'order.handover_without_code', orderId, overrideReason, null, null);
    }
    await db.query(`update orders set status = 'completed', closed_at = now() where id = $1`, [orderId]);
    if (order.customer_id) await commitPoints(db, order.customer_id, orderId, order.redeemed_points);
    await addEvent(db, orderId, 'completed', { type: 'staff', id: staff.userId });
    const points = await awardPointsIfDue(db, orderId);
    if (points !== null) await addEvent(db, orderId, 'points_awarded', { type: 'system' }, null, { points });
    await notifyOrder(db, order.branch_id, orderId, 'completed');
  });
}

/** Cash received. Separate from preparation, safe to repeat: a second tap changes nothing. */
export async function confirmPayment(staff: StaffCtx, orderId: number) {
  requireRole(staff, FRONT);
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    if (order.status === 'rejected' || order.status === 'cancelled') {
      throw conflict('invalid_transition', 'A closed order cannot be paid.', { status: order.status });
    }
    if (order.payment_status !== 'unpaid') return;
    await db.query(
      `update orders set payment_status = 'paid', paid_at = now(), paid_confirmed_by = $2 where id = $1`,
      [orderId, staff.userId],
    );
    await addEvent(db, orderId, 'paid', { type: 'staff', id: staff.userId });
    const points = await awardPointsIfDue(db, orderId);
    if (points !== null) await addEvent(db, orderId, 'points_awarded', { type: 'system' }, null, { points });
    await notifyOrder(db, order.branch_id, orderId, 'paid');
  });
}

/** Move the promised time: +5 / +10, or a manual number of minutes from now with a reason. */
export async function adjustEta(
  staff: StaffCtx,
  orderId: number,
  change: { addMinutes?: number; minutesFromNow?: number; reason?: string | null },
) {
  requireRole(staff, FRONT);
  await tx(async (db) => {
    const order = await lockOrder(db, orderId, staff);
    requireStatus(order, ['accepted', 'preparing']);
    const before = { from: iso(order.eta_from), to: iso(order.eta_to) };
    let updated: { eta_from: Date; eta_to: Date } | undefined;
    if (change.minutesFromNow !== undefined) {
      if (!change.reason) throw badRequest('reason_required', 'A manual time needs a reason.');
      updated = await one(
        `update orders
            set eta_to = now() + make_interval(mins => $2),
                eta_from = now() + make_interval(mins => greatest($2 - (eta_max_minutes - eta_min_minutes), 1))
          where id = $1 returning eta_from, eta_to`,
        [orderId, change.minutesFromNow],
        db,
      );
    } else {
      updated = await one(
        `update orders
            set eta_from = eta_from + make_interval(mins => $2), eta_to = eta_to + make_interval(mins => $2)
          where id = $1 returning eta_from, eta_to`,
        [orderId, change.addMinutes ?? 5],
        db,
      );
    }
    const after = { from: iso(updated!.eta_from), to: iso(updated!.eta_to) };
    await addEvent(db, orderId, 'eta_changed', { type: 'staff', id: staff.userId }, change.reason ?? null, {
      before,
      after,
    });
    await audit(db, staff, 'order.eta', orderId, change.reason ?? null, before, after);
    await notifyOrder(db, order.branch_id, orderId, 'eta_changed');
  });
}

const staffClaims = (staff: StaffCtx): Claims => ({ role: 'staff', branchIds: [staff.branchId] });

/** The board: everything in progress, plus what closed in the last few hours. */
export async function staffBoard(staff: StaffCtx): Promise<StaffOrder[]> {
  const rows = await readAs(staffClaims(staff), (db) =>
    query<OrderRow>(
      `${ORDER_SQL}
        where o.status in ('pending', 'accepted', 'preparing', 'ready')
           or o.closed_at > now() - interval '3 hours'
        order by o.placed_at`,
      [],
      db,
    ),
  );
  return rows.map(toStaff);
}

export async function staffOrder(staff: StaffCtx, orderId: number) {
  return readAs(staffClaims(staff), async (db: pg.PoolClient) => {
    const row = await one<OrderRow>(`${ORDER_SQL} where o.id = $1`, [orderId], db);
    if (!row) throw notFound('Order');
    const events = await query<{
      id: number;
      kind: string;
      actor_type: OrderEventView['actorType'];
      note: string | null;
      meta: Record<string, unknown>;
      created_at: Date;
    }>(
      'select id, kind, actor_type, note, meta, created_at from order_events where order_id = $1 order by created_at, id',
      [orderId],
      db,
    );
    return {
      order: toStaff(row),
      pickupCodeLength: 4,
      events: events.map((e): OrderEventView => ({
        id: e.id,
        kind: e.kind,
        actorType: e.actor_type,
        actorName: null,
        note: e.note,
        meta: e.meta,
        createdAt: e.created_at.toISOString(),
      })),
    };
  });
}

/** The public "now serving" screen: order codes only, by design of the SQL function behind it. */
export async function displayBoard(branchId: number) {
  const rows = await readAs({ role: 'client' }, (db) =>
    query<{ code: string; status: string }>('select code, status from display_board($1)', [branchId], db),
  );
  return {
    preparing: rows.filter((r) => r.status !== 'ready').map((r) => r.code),
    ready: rows.filter((r) => r.status === 'ready').map((r) => r.code),
  };
}
