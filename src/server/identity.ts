import { createHash } from 'node:crypto';
import { one, pool, tx, type Db } from './db';
import { badRequest, conflict, forbidden } from './errors';
import { audit } from './manage';
import type { StaffCtx } from './orders';

// The shop's identity and its business rules, edited by the owner:
// names, address, preparation window, fee and tax, the loyalty rule.
//
//   - Owner only. These are business decisions (what the shop is called, what
//     it charges, what a point is worth), not day-to-day operation.
//   - Currency and time zone can be chosen while the shop has no orders. After
//     the first order they are fixed: every stored price and every opening hour
//     would silently mean something else.
//   - A save quotes the fingerprint of what the form was showing, and only the
//     fields that really changed go to the change log, with before and after.

const SHOP_COLUMNS = {
  nameAr: 'name_ar',
  nameEn: 'name_en',
  taglineAr: 'tagline_ar',
  taglineEn: 'tagline_en',
  kind: 'kind',
  currency: 'currency',
  timeZone: 'timezone',
  isDemo: 'is_demo',
} as const;
const BRANCH_COLUMNS = {
  branchNameAr: 'name_ar',
  branchNameEn: 'name_en',
  addressAr: 'address_ar',
  addressEn: 'address_en',
  latitude: 'latitude',
  longitude: 'longitude',
  phone: 'phone',
  isDemoLocation: 'is_demo_location',
  basePrepMin: 'base_prep_min',
  basePrepMax: 'base_prep_max',
  cancelPolicyAr: 'cancel_policy_ar',
  cancelPolicyEn: 'cancel_policy_en',
  serviceFeeMinor: 'service_fee_minor',
  taxRateBp: 'tax_rate_bp',
  loyaltyEarnPerUnit: 'loyalty_earn_per_unit',
  loyaltyBlockPoints: 'loyalty_block_points',
  loyaltyBlockValueMinor: 'loyalty_block_value_minor',
} as const;

export const SHOP_KINDS = ['restaurant', 'cafe', 'drinks', 'mixed'] as const;

export interface IdentityValues {
  nameAr: string;
  nameEn: string;
  taglineAr: string | null;
  taglineEn: string | null;
  kind: (typeof SHOP_KINDS)[number];
  currency: string;
  timeZone: string;
  /** "This is a demonstration, not a real business" — shown to customers while true. */
  isDemo: boolean;
  branchNameAr: string;
  branchNameEn: string;
  addressAr: string;
  addressEn: string;
  latitude: number;
  longitude: number;
  phone: string | null;
  /** "This address is an example" — shown next to the address while true. */
  isDemoLocation: boolean;
  basePrepMin: number;
  basePrepMax: number;
  cancelPolicyAr: string | null;
  cancelPolicyEn: string | null;
  serviceFeeMinor: number;
  /** Basis points: 1800 = 18 %. */
  taxRateBp: number;
  loyaltyEarnPerUnit: number;
  loyaltyBlockPoints: number;
  loyaltyBlockValueMinor: number;
}
type Field = keyof IdentityValues;
const FIELDS = [...Object.keys(SHOP_COLUMNS), ...Object.keys(BRANCH_COLUMNS)] as Field[];

const select = (columns: Record<string, string>) =>
  Object.entries(columns)
    .map(([key, column]) => `${column} as "${key}"`)
    .join(', ');

async function read(
  db: Db,
  branchId: number,
  lock = false,
): Promise<{ shopId: number; values: IdentityValues }> {
  const branch = await one<Record<string, unknown> & { shop_id: number }>(
    `select shop_id, ${select(BRANCH_COLUMNS)} from branches where id = $1 ${lock ? 'for update' : ''}`,
    [branchId],
    db,
  );
  const shop = await one<Record<string, unknown>>(
    `select ${select(SHOP_COLUMNS)} from shops where id = $1 ${lock ? 'for update' : ''}`,
    [branch!.shop_id],
    db,
  );
  const { shop_id: shopId, ...rest } = branch!;
  return { shopId, values: { ...shop, ...rest } as unknown as IdentityValues };
}

/** A fingerprint of everything on the form; a save must quote the one it was editing. */
export const identitySignature = (values: IdentityValues) =>
  createHash('sha256')
    .update(JSON.stringify(FIELDS.map((f) => values[f])))
    .digest('hex')
    .slice(0, 16);

function requireOwner(staff: StaffCtx) {
  if (staff.role !== 'owner')
    throw forbidden('role_required', 'Only the owner can change the shop identity.');
}

const hasOrders = async (db: Db, shopId: number) =>
  Boolean(
    await one(
      'select 1 from orders o join branches b on b.id = o.branch_id where b.shop_id = $1 limit 1',
      [shopId],
      db,
    ),
  );

export async function shopIdentity(staff: StaffCtx) {
  requireOwner(staff);
  const { shopId, values } = await read(pool, staff.branchId);
  return {
    values,
    signature: identitySignature(values),
    /** True once the shop has orders: currency and time zone can no longer change. */
    locked: await hasOrders(pool, shopId),
    kinds: SHOP_KINDS,
  };
}
export type ShopIdentity = Awaited<ReturnType<typeof shopIdentity>>;

export async function saveIdentity(
  staff: StaffCtx,
  signature: string,
  input: IdentityValues,
): Promise<{ changed: Field[] }> {
  requireOwner(staff);
  // Six decimals is what the column keeps (about 11 cm); compare and store the same number.
  const values: IdentityValues = {
    ...input,
    latitude: Math.round(input.latitude * 1e6) / 1e6,
    longitude: Math.round(input.longitude * 1e6) / 1e6,
  };
  if (values.basePrepMin > values.basePrepMax) {
    throw badRequest('prep_range', 'The shortest preparation time cannot be longer than the longest.');
  }
  if (!Intl.supportedValuesOf('currency').includes(values.currency)) {
    throw badRequest('currency_unknown', 'That is not a known currency code.');
  }
  return tx(async (db) => {
    const { shopId, values: before } = await read(db, staff.branchId, true);
    if (identitySignature(before) !== signature) {
      throw conflict('stale_identity', 'The shop identity was changed on another screen.');
    }
    const changed = FIELDS.filter((f) => before[f] !== values[f]);
    if (changed.length === 0) return { changed };

    const fixed = changed.filter((f) => f === 'currency' || f === 'timeZone');
    if (fixed.length > 0 && (await hasOrders(db, shopId))) {
      throw conflict(
        'locked_after_orders',
        'Currency and time zone cannot change once the shop has orders.',
        {
          fields: fixed,
        },
      );
    }
    if (changed.includes('timeZone')) {
      const known = await one('select 1 from pg_timezone_names where name = $1', [values.timeZone], db);
      if (!known) throw badRequest('timezone_unknown', 'That is not a known time zone.');
    }

    const assignments = (columns: Record<string, string>, offset: number) =>
      Object.values(columns)
        .map((column, i) => `${column} = $${i + offset}`)
        .join(', ');
    const shopKeys = Object.keys(SHOP_COLUMNS) as Field[];
    const branchKeys = Object.keys(BRANCH_COLUMNS) as Field[];
    await db.query(`update shops set ${assignments(SHOP_COLUMNS, 2)} where id = $1`, [
      shopId,
      ...shopKeys.map((k) => values[k]),
    ]);
    await db.query(`update branches set ${assignments(BRANCH_COLUMNS, 2)} where id = $1`, [
      staff.branchId,
      ...branchKeys.map((k) => values[k]),
    ]);
    const only = (source: IdentityValues) => Object.fromEntries(changed.map((f) => [f, source[f]]));
    await audit(db, staff, 'identity.update', 'shop', shopId, null, only(before), only(values));
    await db.query(`select pg_notify('order_events', $1)`, [
      JSON.stringify({ b: staff.branchId, o: 0, k: 'shop' }),
    ]);
    return { changed };
  });
}
