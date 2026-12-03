import type { OpenState, ShopInfo } from '@/shared/types';
import { config } from './config';
import { one, pool, type Db } from './db';
import { notFound } from './errors';

export interface BranchRow {
  id: number;
  shop_id: number;
  name_ar: string;
  name_en: string;
  address_ar: string;
  address_en: string;
  latitude: number;
  longitude: number;
  phone: string | null;
  is_demo_location: boolean;
  accepting_orders: boolean;
  paused_reason: string | null;
  paused_until: Date | null;
  base_prep_min: number;
  base_prep_max: number;
  service_fee_minor: number;
  tax_rate_bp: number;
  loyalty_earn_per_unit: number;
  loyalty_block_points: number;
  loyalty_block_value_minor: number;
  cancel_policy_ar: string | null;
  cancel_policy_en: string | null;
  currency: string;
  timezone: string;
  shop_name_ar: string;
  shop_name_en: string;
  kind: string;
  tagline_ar: string | null;
  tagline_en: string | null;
  is_demo: boolean;
}

const BRANCH_SQL = `
  select b.*, s.currency, s.timezone, s.name_ar as shop_name_ar, s.name_en as shop_name_en,
         s.kind, s.tagline_ar, s.tagline_en, s.is_demo
    from branches b join shops s on s.id = b.shop_id`;

/** This version runs one branch; the schema already keys everything by branch. */
export async function defaultBranch(db: Db = pool): Promise<BranchRow> {
  const row = await one<BranchRow>(`${BRANCH_SQL} order by b.id limit 1`, [], db);
  if (!row) throw notFound('Branch');
  return row;
}

export async function branchById(id: number, db: Db = pool, lock = false): Promise<BranchRow> {
  const row = await one<BranchRow>(
    `${BRANCH_SQL} where b.id = $1 ${lock ? 'for update of b' : ''}`,
    [id],
    db,
  );
  if (!row) throw notFound('Branch');
  return row;
}

/** Open / closed is decided by the database clock and the shop's time zone, never the browser's. */
export async function openState(branch: BranchRow, db: Db = pool, at?: Date): Promise<OpenState> {
  const row = await one<{
    is_open: boolean;
    source: 'schedule' | 'override';
    closes_at: Date | null;
    opens_at: Date | null;
    now: Date;
  }>(
    `select s.is_open, s.source, s.closes_at, s.opens_at, coalesce($2::timestamptz, now()) as now
       from branch_open_state($1, coalesce($2::timestamptz, now())) s`,
    [branch.id, at ?? null],
    db,
  );
  const now = row!.now;
  const paused = !branch.accepting_orders && (!branch.paused_until || branch.paused_until > now);
  return {
    isOpen: row!.is_open,
    source: row!.source,
    closesAt: row!.closes_at?.toISOString() ?? null,
    opensAt: row!.opens_at?.toISOString() ?? null,
    acceptingOrders: row!.is_open && !paused,
    pausedReason: paused ? branch.paused_reason : null,
    serverTime: now.toISOString(),
    timeZone: branch.timezone,
  };
}

export async function shopInfo(db: Db = pool): Promise<ShopInfo> {
  const b = await defaultBranch(db);
  return {
    env: config.appEnv,
    demoMode: config.demoMode,
    shop: {
      nameAr: b.shop_name_ar,
      nameEn: b.shop_name_en,
      kind: b.kind,
      currency: b.currency,
      timeZone: b.timezone,
      taglineAr: b.tagline_ar,
      taglineEn: b.tagline_en,
      isDemo: b.is_demo,
    },
    branch: {
      id: b.id,
      nameAr: b.name_ar,
      nameEn: b.name_en,
      addressAr: b.address_ar,
      addressEn: b.address_en,
      latitude: b.latitude,
      longitude: b.longitude,
      phone: b.phone,
      isDemoLocation: b.is_demo_location,
      cancelPolicyAr: b.cancel_policy_ar,
      cancelPolicyEn: b.cancel_policy_en,
      basePrepMin: b.base_prep_min,
      basePrepMax: b.base_prep_max,
    },
    loyalty: {
      earnPerUnit: b.loyalty_earn_per_unit,
      blockPoints: b.loyalty_block_points,
      blockValueMinor: b.loyalty_block_value_minor,
    },
    open: await openState(b, db),
  };
}
