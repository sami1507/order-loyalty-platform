import type { Menu } from '@/shared/types';
import { query, pool, type Db } from './db';

/** The public menu of a shop: visible categories, their products, and the option groups they use. */
export async function getMenu(shopId: number, db: Db = pool): Promise<Menu> {
  const categories = await query<{ id: number; slug: string; name_ar: string; name_en: string }>(
    'select id, slug, name_ar, name_en from categories where shop_id = $1 and is_visible order by sort, id',
    [shopId],
    db,
  );
  const products = await query<{
    id: number;
    slug: string;
    category_id: number;
    name_ar: string;
    name_en: string;
    desc_ar: string | null;
    desc_en: string | null;
    price_minor: number;
    image: string | null;
    is_available: boolean;
    is_featured: boolean;
    prep_minutes: number;
    ingredients_ar: string | null;
    ingredients_en: string | null;
    allergens_ar: string | null;
    allergens_en: string | null;
    max_per_order: number | null;
    stock_qty: number | null;
    group_ids: number[];
  }>(
    `select p.id, p.slug, p.category_id, p.name_ar, p.name_en, p.desc_ar, p.desc_en, p.price_minor, p.image,
            p.is_available, p.is_featured, p.prep_minutes, p.ingredients_ar, p.ingredients_en,
            p.allergens_ar, p.allergens_en, p.max_per_order, p.stock_qty,
            coalesce((select array_agg(pg.group_id order by pg.sort)
                        from product_option_groups pg where pg.product_id = p.id), '{}') as group_ids
       from products p
       join categories c on c.id = p.category_id and c.is_visible
      where p.shop_id = $1 and p.archived_at is null
      order by c.sort, p.sort, p.id`,
    [shopId],
    db,
  );
  const groups = await query<{
    id: number;
    code: string;
    name_ar: string;
    name_en: string;
    min_select: number;
    max_select: number;
    options: {
      id: number;
      nameAr: string;
      nameEn: string;
      priceDeltaMinor: number;
      isAvailable: boolean;
      isDefault: boolean;
    }[];
  }>(
    `select g.id, g.code, g.name_ar, g.name_en, g.min_select, g.max_select,
            coalesce((select json_agg(json_build_object(
                        'id', o.id, 'nameAr', o.name_ar, 'nameEn', o.name_en,
                        'priceDeltaMinor', o.price_delta_minor, 'isAvailable', o.is_available,
                        'isDefault', o.is_default) order by o.sort, o.id)
                        from options o where o.group_id = g.id), '[]') as options
       from option_groups g
      where g.shop_id = $1
      order by g.id`,
    [shopId],
    db,
  );
  return {
    categories: categories.map((c) => ({ id: c.id, slug: c.slug, nameAr: c.name_ar, nameEn: c.name_en })),
    products: products.map((p) => ({
      id: p.id,
      slug: p.slug,
      categoryId: p.category_id,
      nameAr: p.name_ar,
      nameEn: p.name_en,
      descAr: p.desc_ar,
      descEn: p.desc_en,
      priceMinor: p.price_minor,
      image: p.image,
      isAvailable: p.is_available && (p.stock_qty === null || p.stock_qty > 0),
      isFeatured: p.is_featured,
      prepMinutes: p.prep_minutes,
      ingredientsAr: p.ingredients_ar,
      ingredientsEn: p.ingredients_en,
      allergensAr: p.allergens_ar,
      allergensEn: p.allergens_en,
      maxPerOrder: p.max_per_order,
      stockQty: p.stock_qty,
      groupIds: p.group_ids,
    })),
    groups: groups.map((g) => ({
      id: g.id,
      code: g.code,
      nameAr: g.name_ar,
      nameEn: g.name_en,
      minSelect: g.min_select,
      maxSelect: g.max_select,
      options: g.options,
    })),
    generatedAt: new Date().toISOString(),
  };
}
