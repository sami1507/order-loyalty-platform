import { one, query, tx } from './db';
import { badRequest, forbidden, notFound } from './errors';
import type { StaffCtx } from './orders';
import { branchById, openState } from './shop';

const isLead = (staff: StaffCtx) => staff.role === 'owner' || staff.role === 'manager';
export function requireLead(staff: StaffCtx) {
  if (!isLead(staff)) throw forbidden('role_required', 'Only a manager or the owner can do this.');
}

export async function audit(
  db: { query: (text: string, params: unknown[]) => Promise<unknown> },
  staff: StaffCtx,
  action: string,
  entity: string,
  entityId: number | null,
  reason: string | null,
  before: unknown,
  after: unknown,
) {
  await db.query(
    `insert into audit_log (branch_id, user_id, action, entity, entity_id, reason, before, after)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      staff.branchId,
      staff.userId,
      action,
      entity,
      entityId,
      reason,
      JSON.stringify(before),
      JSON.stringify(after),
    ],
  );
}

/** Stop taking new orders without closing the shop — "the kitchen is full". */
export async function pauseOrders(staff: StaffCtx, reason: string, minutes: number | null) {
  requireLead(staff);
  await tx(async (db) => {
    await db.query(
      `update branches set accepting_orders = false, paused_reason = $2,
              paused_until = case when $3::int is null then null else now() + make_interval(mins => $3::int) end
        where id = $1`,
      [staff.branchId, reason, minutes],
    );
    await audit(db, staff, 'branch.pause', 'branch', staff.branchId, reason, null, { minutes });
    await db.query(`select pg_notify('order_events', $1)`, [
      JSON.stringify({ b: staff.branchId, o: 0, k: 'shop' }),
    ]);
  });
}

export async function resumeOrders(staff: StaffCtx) {
  requireLead(staff);
  await tx(async (db) => {
    await db.query(
      'update branches set accepting_orders = true, paused_reason = null, paused_until = null where id = $1',
      [staff.branchId],
    );
    await audit(db, staff, 'branch.resume', 'branch', staff.branchId, null, null, null);
    await db.query(`select pg_notify('order_events', $1)`, [
      JSON.stringify({ b: staff.branchId, o: 0, k: 'shop' }),
    ]);
  });
}

/** Force the shop open or closed for a while, whatever the weekly schedule says. Always has an end and a reason. */
export async function overrideHours(
  staff: StaffCtx,
  mode: 'open' | 'closed',
  minutes: number,
  reason: string,
) {
  requireLead(staff);
  if (minutes < 5 || minutes > 24 * 60)
    throw badRequest('invalid_duration', 'Choose between 5 minutes and 24 hours.');
  await tx(async (db) => {
    await db.query(
      'update hours_overrides set cancelled_at = now() where branch_id = $1 and cancelled_at is null and until > now()',
      [staff.branchId],
    );
    await db.query(
      `insert into hours_overrides (branch_id, mode, until, reason, created_by)
       values ($1, $2, now() + make_interval(mins => $3), $4, $5)`,
      [staff.branchId, mode, minutes, reason, staff.userId],
    );
    await audit(db, staff, 'hours.override', 'branch', staff.branchId, reason, null, { mode, minutes });
    await db.query(`select pg_notify('order_events', $1)`, [
      JSON.stringify({ b: staff.branchId, o: 0, k: 'shop' }),
    ]);
  });
}

export async function clearOverride(staff: StaffCtx) {
  requireLead(staff);
  await tx(async (db) => {
    const res = await db.query(
      'update hours_overrides set cancelled_at = now() where branch_id = $1 and cancelled_at is null and until > now()',
      [staff.branchId],
    );
    if (res.rowCount)
      await audit(db, staff, 'hours.override_cleared', 'branch', staff.branchId, null, null, null);
    await db.query(`select pg_notify('order_events', $1)`, [
      JSON.stringify({ b: staff.branchId, o: 0, k: 'shop' }),
    ]);
  });
}

/** "We ran out": front-of-house staff can switch a product off and on again. */
export async function setProductAvailability(staff: StaffCtx, productId: number, isAvailable: boolean) {
  if (staff.role === 'prep') throw forbidden('role_required', 'Your role does not allow this action.');
  await tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const before = await one<{ is_available: boolean }>(
      'select is_available from products where id = $1 and shop_id = $2 for update',
      [productId, branch.shop_id],
      db,
    );
    if (!before) throw notFound('Product');
    await db.query(
      'update products set is_available = $2, version = version + 1, updated_at = now() where id = $1',
      [productId, isAvailable],
    );
    await audit(db, staff, 'product.availability', 'product', productId, null, before, {
      is_available: isAvailable,
    });
    await db.query(`select pg_notify('order_events', $1)`, [
      JSON.stringify({ b: staff.branchId, o: 0, k: 'menu' }),
    ]);
  });
}

/** Numbers for the manager's screen, all computed from stored orders for "today" in the shop's time zone. */
export async function manageOverview(staff: StaffCtx) {
  const branch = await branchById(staff.branchId);
  const today = `date_trunc('day', now() at time zone $2) at time zone $2`;
  const summary = await one<{
    orders: number;
    open: number;
    completed: number;
    dropped: number;
    paid_minor: number;
    unpaid_minor: number;
    avg_prep_min: number | null;
  }>(
    `select count(*) filter (where status not in ('rejected', 'cancelled'))::int as orders,
            count(*) filter (where status in ('pending', 'accepted', 'preparing', 'ready'))::int as open,
            count(*) filter (where status = 'completed')::int as completed,
            count(*) filter (where status in ('rejected', 'cancelled'))::int as dropped,
            coalesce(sum(total_minor) filter (where payment_status = 'paid'), 0)::int as paid_minor,
            coalesce(sum(total_minor) filter (where payment_status = 'unpaid' and status not in ('rejected', 'cancelled')), 0)::int as unpaid_minor,
            round(avg(extract(epoch from ready_at - accepted_at) / 60) filter (where ready_at is not null and accepted_at is not null))::int as avg_prep_min
       from orders where branch_id = $1 and placed_at >= ${today}`,
    [staff.branchId, branch.timezone],
  );
  const top = await query<{ name_ar: string; name_en: string; qty: number }>(
    `select i.name_ar, i.name_en, sum(i.qty)::int as qty
       from order_items i join orders o on o.id = i.order_id
      where o.branch_id = $1 and o.placed_at >= ${today} and o.status not in ('rejected', 'cancelled')
      group by i.name_ar, i.name_en order by qty desc, i.name_en limit 5`,
    [staff.branchId, branch.timezone],
  );
  const products = await query<{
    id: number;
    name_ar: string;
    name_en: string;
    is_available: boolean;
    stock_qty: number | null;
    category_ar: string;
    category_en: string;
  }>(
    `select p.id, p.name_ar, p.name_en, p.is_available, p.stock_qty, c.name_ar as category_ar, c.name_en as category_en
       from products p join categories c on c.id = p.category_id
      where p.shop_id = $1 and p.archived_at is null order by c.sort, p.sort, p.id`,
    [branch.shop_id],
  );
  const hours = await query<{ weekday: number; opens: string; closes: string }>(
    `select weekday, to_char(opens, 'HH24:MI') as opens, to_char(closes, 'HH24:MI') as closes
       from business_hours where branch_id = $1 order by weekday, opens`,
    [staff.branchId],
  );
  const override = await one<{ mode: 'open' | 'closed'; until: Date; reason: string }>(
    `select mode, until, reason from hours_overrides
      where branch_id = $1 and cancelled_at is null and starts_at <= now() and until > now()
      order by id desc limit 1`,
    [staff.branchId],
  );
  const log = isLead(staff)
    ? await query<{
        id: number;
        action: string;
        reason: string | null;
        created_at: Date;
        full_name: string | null;
      }>(
        `select a.id, a.action, a.reason, a.created_at, u.full_name
           from audit_log a left join users u on u.id = a.user_id
          where a.branch_id = $1 order by a.created_at desc, a.id desc limit 15`,
        [staff.branchId],
      )
    : [];
  return {
    canManage: isLead(staff),
    open: await openState(branch),
    summary: {
      orders: summary!.orders,
      open: summary!.open,
      completed: summary!.completed,
      dropped: summary!.dropped,
      paidMinor: summary!.paid_minor,
      unpaidMinor: summary!.unpaid_minor,
      avgPrepMinutes: summary!.avg_prep_min,
    },
    top: top.map((t) => ({ nameAr: t.name_ar, nameEn: t.name_en, qty: t.qty })),
    products: products.map((p) => ({
      id: p.id,
      nameAr: p.name_ar,
      nameEn: p.name_en,
      isAvailable: p.is_available,
      stockQty: p.stock_qty,
      categoryAr: p.category_ar,
      categoryEn: p.category_en,
    })),
    hours,
    override: override
      ? { mode: override.mode, until: override.until.toISOString(), reason: override.reason }
      : null,
    log: log.map((l) => ({
      id: l.id,
      action: l.action,
      reason: l.reason,
      by: l.full_name,
      at: l.created_at.toISOString(),
    })),
  };
}
