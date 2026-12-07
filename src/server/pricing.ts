import type { CartIssue, CartLineInput, PricedLine, Quote } from '@/shared/types';
import { one, query, type Db } from './db';
import { estimate, stationLoad } from './eta';
import type { BranchRow } from './shop';

export interface QuoteOptions {
  couponCode?: string | null;
  /** Points the customer wants to spend; rounded down to whole blocks. */
  redeemPoints?: number;
  customerId?: number | null;
}

interface ProductRow {
  id: number;
  name_ar: string;
  name_en: string;
  price_minor: number;
  station_code: string;
  prep_minutes: number;
  is_available: boolean;
  max_per_order: number | null;
  stock_qty: number | null;
  category_visible: boolean;
  archived: boolean;
}
interface OptionRow {
  id: number;
  product_id: number;
  group_id: number;
  group_ar: string;
  group_en: string;
  min_select: number;
  max_select: number;
  name_ar: string;
  name_en: string;
  price_delta_minor: number;
  is_available: boolean;
  is_default: boolean;
}

/**
 * Price a cart from the database, never from numbers the browser sent.
 *
 * Problems (sold out, missing required choice, bad coupon…) come back as
 * `issues` instead of an exception, so the cart can show each one where it
 * belongs. A cart with issues cannot be turned into an order.
 */
export async function quoteCart(
  db: Db,
  branch: BranchRow,
  lines: CartLineInput[],
  options: QuoteOptions = {},
): Promise<Quote> {
  const issues: CartIssue[] = [];
  const productIds = [...new Set(lines.map((l) => l.productId))];

  const products = new Map(
    (
      await query<ProductRow>(
        `select p.id, p.name_ar, p.name_en, p.price_minor, p.station_code, p.prep_minutes, p.is_available,
                p.max_per_order, p.stock_qty, c.is_visible as category_visible,
                p.archived_at is not null as archived
           from products p join categories c on c.id = p.category_id
          where p.shop_id = $1 and p.id = any ($2::bigint[])`,
        [branch.shop_id, productIds],
        db,
      )
    ).map((p) => [p.id, p]),
  );
  const optionRows = await query<OptionRow>(
    `select o.id, pg.product_id, g.id as group_id, g.name_ar as group_ar, g.name_en as group_en,
            g.min_select, g.max_select, o.name_ar, o.name_en, o.price_delta_minor, o.is_available, o.is_default
       from product_option_groups pg
       join option_groups g on g.id = pg.group_id
       join options o on o.group_id = g.id
      where pg.product_id = any ($1::bigint[])
      order by pg.sort, o.sort, o.id`,
    [productIds],
    db,
  );

  // Quantity limits and stock apply to a product across all of its cart lines.
  const totalQty = new Map<number, number>();
  for (const line of lines) totalQty.set(line.productId, (totalQty.get(line.productId) ?? 0) + line.qty);

  const priced: PricedLine[] = [];
  lines.forEach((line, index) => {
    const product = products.get(line.productId);
    if (!product) {
      issues.push({ code: 'product_missing', line: index, productId: line.productId });
      return;
    }
    const wanted = totalQty.get(product.id)!;
    if (!product.is_available || !product.category_visible || product.archived) {
      issues.push({ code: 'product_unavailable', line: index, productId: product.id });
    } else if (product.stock_qty !== null && product.stock_qty < wanted) {
      issues.push({
        code: 'out_of_stock',
        line: index,
        productId: product.id,
        detail: { available: product.stock_qty },
      });
    } else if (product.max_per_order !== null && wanted > product.max_per_order) {
      issues.push({
        code: 'over_limit',
        line: index,
        productId: product.id,
        detail: { max: product.max_per_order },
      });
    }

    const available = optionRows.filter((o) => o.product_id === product.id);
    const chosen = [...new Set(line.optionIds)].map((id) => available.find((o) => o.id === id));
    if (chosen.some((o) => !o)) issues.push({ code: 'option_invalid', line: index, productId: product.id });
    const valid = chosen.filter((o): o is OptionRow => Boolean(o));
    for (const option of valid) {
      if (!option.is_available) {
        issues.push({
          code: 'option_unavailable',
          line: index,
          productId: product.id,
          detail: { option: option.name_ar },
        });
      }
    }
    const groups = new Map<number, OptionRow>();
    for (const o of available) groups.set(o.group_id, o);
    for (const group of groups.values()) {
      const count = valid.filter((o) => o.group_id === group.group_id).length;
      if (count < group.min_select) {
        issues.push({
          code: 'option_required',
          line: index,
          productId: product.id,
          detail: { group: group.group_ar, groupEn: group.group_en },
        });
      } else if (count > group.max_select) {
        issues.push({
          code: 'option_limit',
          line: index,
          productId: product.id,
          detail: { group: group.group_ar, groupEn: group.group_en, max: group.max_select },
        });
      }
    }

    const unit = product.price_minor + valid.reduce((sum, o) => sum + o.price_delta_minor, 0);
    priced.push({
      productId: product.id,
      nameAr: product.name_ar,
      nameEn: product.name_en,
      qty: line.qty,
      optionIds: valid.map((o) => o.id),
      note: line.note?.trim() || null,
      stationCode: product.station_code,
      prepMinutes: product.prep_minutes,
      basePriceMinor: product.price_minor,
      unitPriceMinor: unit,
      lineTotalMinor: unit * line.qty,
      // Default choices are part of the product as described; only real choices are listed.
      options: valid
        .filter((o) => !(o.is_default && o.price_delta_minor === 0))
        .map((o) => ({
          groupAr: o.group_ar,
          groupEn: o.group_en,
          nameAr: o.name_ar,
          nameEn: o.name_en,
          priceDeltaMinor: o.price_delta_minor,
        })),
    });
  });

  const subtotal = priced.reduce((sum, l) => sum + l.lineTotalMinor, 0);

  // Coupon: validated here, counted as used only when an order is actually placed.
  let couponCode: string | null = null;
  let couponDiscount = 0;
  const code = options.couponCode?.trim().toUpperCase();
  if (code) {
    const coupon = await one<{ kind: string; value: number; min_subtotal_minor: number }>(
      `select kind, value, min_subtotal_minor from coupons
        where shop_id = $1 and code = $2 and is_active
          and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now())
          and (max_uses is null or used_count < max_uses)`,
      [branch.shop_id, code],
      db,
    );
    if (!coupon) issues.push({ code: 'coupon_invalid' });
    else if (subtotal < coupon.min_subtotal_minor) {
      issues.push({ code: 'coupon_min', detail: { min: coupon.min_subtotal_minor } });
    } else {
      couponCode = code;
      couponDiscount =
        coupon.kind === 'percent'
          ? Math.floor((subtotal * coupon.value) / 100)
          : Math.min(coupon.value, subtotal);
    }
  }

  // Points: whole blocks only, never more than the customer can spend or the order is worth.
  let redeemedPoints = 0;
  let pointsDiscount = 0;
  const wantedBlocks = Math.floor((options.redeemPoints ?? 0) / branch.loyalty_block_points);
  if (wantedBlocks > 0) {
    if (!options.customerId) issues.push({ code: 'points_requires_account' });
    else {
      const account = await one<{ balance: number; reserved: number }>(
        'select balance, reserved from loyalty_accounts where customer_id = $1',
        [options.customerId],
        db,
      );
      const spendable = (account?.balance ?? 0) - (account?.reserved ?? 0);
      const room = subtotal - couponDiscount;
      const usefulBlocks =
        branch.loyalty_block_value_minor > 0 ? Math.floor(room / branch.loyalty_block_value_minor) : 0;
      const blocks = Math.min(wantedBlocks, usefulBlocks);
      if (blocks * branch.loyalty_block_points > spendable) {
        issues.push({ code: 'points_insufficient', detail: { available: spendable } });
      } else {
        redeemedPoints = blocks * branch.loyalty_block_points;
        pointsDiscount = blocks * branch.loyalty_block_value_minor;
      }
    }
  }

  const afterDiscounts = subtotal - couponDiscount - pointsDiscount;
  const fee = priced.length ? branch.service_fee_minor : 0;
  const tax = Math.round(((afterDiscounts + fee) * branch.tax_rate_bp) / 10_000);
  const load = await stationLoad(db, branch.id);

  return {
    lines: priced,
    issues,
    currency: branch.currency,
    subtotalMinor: subtotal,
    couponCode,
    couponDiscountMinor: couponDiscount,
    redeemedPoints,
    pointsDiscountMinor: pointsDiscount,
    feeMinor: fee,
    taxMinor: tax,
    totalMinor: afterDiscounts + fee + tax,
    eta: estimate({
      items: priced.map((l) => ({
        stationCode: l.stationCode,
        prepMinutes: l.prepMinutes,
        qty: l.qty,
        optionCount: l.options.length,
      })),
      ...load,
      baseMin: branch.base_prep_min,
      baseMax: branch.base_prep_max,
    }),
  };
}
