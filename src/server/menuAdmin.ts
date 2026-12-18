import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type pg from 'pg';
import { one, query, tx } from './db';
import { badRequest, conflict, notFound } from './errors';
import { audit, requireLead } from './manage';
import type { StaffCtx } from './orders';
import { branchById } from './shop';

// The manager's and the owner's menu editor: products, prices, categories, options.
//
// Three rules hold for every change here:
//   1. the server decides who may edit and what is valid — the screen is only a form;
//   2. a save names the version it was looking at, and a row that moved on is not overwritten;
//   3. every change is written to the audit log with the values before and after.
// Orders already placed are never touched: order_items keeps its own copy of names and prices.

export interface ProductInput {
  /** Absent: create a new product. */
  id?: number;
  /** The version the editor was showing. Required with `id`. */
  version?: number;
  nameAr: string;
  nameEn: string;
  descAr: string | null;
  descEn: string | null;
  priceMinor: number;
  categoryId: number;
  stationCode: string;
  image: string | null;
  isAvailable: boolean;
  isFeatured: boolean;
  prepMinutes: number;
  stockQty: number | null;
  maxPerOrder: number | null;
  groupIds: number[];
}

export interface OptionInput {
  id: number;
  version: number;
  nameAr: string;
  nameEn: string;
  priceDeltaMinor: number;
  isAvailable: boolean;
}

export interface CategoryInput {
  id?: number;
  version?: number;
  nameAr: string;
  nameEn: string;
  isVisible: boolean;
}

interface ProductRow {
  id: number;
  slug: string;
  category_id: number;
  station_code: string;
  name_ar: string;
  name_en: string;
  desc_ar: string | null;
  desc_en: string | null;
  price_minor: number;
  image: string | null;
  is_available: boolean;
  is_featured: boolean;
  prep_minutes: number;
  stock_qty: number | null;
  max_per_order: number | null;
  version: number;
  archived_at: Date | null;
  group_ids: number[];
}

const PRODUCT_COLUMNS = `p.id, p.slug, p.category_id, p.station_code, p.name_ar, p.name_en, p.desc_ar, p.desc_en,
  p.price_minor, p.image, p.is_available, p.is_featured, p.prep_minutes, p.stock_qty, p.max_per_order,
  p.version, p.archived_at,
  coalesce((select array_agg(pg.group_id order by pg.sort)
              from product_option_groups pg where pg.product_id = p.id), '{}') as group_ids`;

const productView = (p: ProductRow) => ({
  id: p.id,
  slug: p.slug,
  categoryId: p.category_id,
  stationCode: p.station_code,
  nameAr: p.name_ar,
  nameEn: p.name_en,
  descAr: p.desc_ar,
  descEn: p.desc_en,
  priceMinor: p.price_minor,
  image: p.image,
  isAvailable: p.is_available,
  isFeatured: p.is_featured,
  prepMinutes: p.prep_minutes,
  stockQty: p.stock_qty,
  maxPerOrder: p.max_per_order,
  version: p.version,
  archived: p.archived_at !== null,
  groupIds: p.group_ids,
});
export type AdminProduct = ReturnType<typeof productView>;

const stale = (version: number) =>
  conflict('stale_menu', 'Someone else changed this while you were editing. Reload and try again.', {
    version,
  });

const notifyMenu = (db: pg.PoolClient, branchId: number) =>
  db.query(`select pg_notify('order_events', $1)`, [JSON.stringify({ b: branchId, o: 0, k: 'menu' })]);

let imageCache: { at: number; list: string[] } | undefined;
/** The illustrations shipped with the app. Uploading new pictures needs file storage, which this build does not have. */
export async function bundledImages(): Promise<string[]> {
  if (imageCache && Date.now() - imageCache.at < 60_000) return imageCache.list;
  let list: string[] = [];
  try {
    list = (await readdir(resolve(process.cwd(), 'public/menu')))
      .filter((f) => /^[a-z0-9-]+\.(svg|webp|avif|png|jpg)$/.test(f))
      .sort()
      .map((f) => `/menu/${f}`);
  } catch {
    // No folder: the editor simply offers no pictures.
  }
  imageCache = { at: Date.now(), list };
  return list;
}

function slugify(name: string, max: number): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
  return slug.length >= 2 ? slug : 'item';
}

async function freeSlug(
  db: pg.PoolClient,
  table: 'products' | 'categories',
  shopId: number,
  name: string,
): Promise<string> {
  const base = slugify(name, table === 'products' ? 50 : 34);
  for (let n = 1; n <= 200; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const taken = await one(
      `select 1 as x from ${table} where shop_id = $1 and slug = $2`,
      [shopId, slug],
      db,
    );
    if (!taken) return slug;
  }
  throw conflict('name_taken', 'Too many items share this name. Choose a different English name.');
}

/**
 * The lowest total a customer could reach with these option groups: in each group, the
 * cheapest choices they are allowed to make. Used so that no price can ever go below zero.
 */
async function lowestDelta(db: pg.PoolClient, groupIds: number[]): Promise<number> {
  if (groupIds.length === 0) return 0;
  const row = await one<{ worst: number }>(
    `select coalesce(sum(d), 0)::int as worst
       from (select (select coalesce(sum(x.price_delta_minor), 0)
                       from (select o.price_delta_minor from options o
                              where o.group_id = g.id and o.price_delta_minor < 0
                              order by o.price_delta_minor limit g.max_select) x) as d
               from option_groups g where g.id = any ($1::bigint[])) s`,
    [groupIds],
    db,
  );
  return row?.worst ?? 0;
}

/** The fields a manager can edit, in one shape for both the stored row and the submitted form. */
const editable = (p: Omit<ProductInput, 'id' | 'version'>) => ({
  nameAr: p.nameAr,
  nameEn: p.nameEn,
  descAr: p.descAr,
  descEn: p.descEn,
  priceMinor: p.priceMinor,
  categoryId: p.categoryId,
  stationCode: p.stationCode,
  image: p.image,
  isAvailable: p.isAvailable,
  isFeatured: p.isFeatured,
  prepMinutes: p.prepMinutes,
  stockQty: p.stockQty,
  maxPerOrder: p.maxPerOrder,
  groupIds: p.groupIds,
});

const changed = <T extends Record<string, unknown>>(before: T, after: T) => {
  const keys = Object.keys(after).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return {
    before: Object.fromEntries(keys.map((k) => [k, before[k]])),
    after: Object.fromEntries(keys.map((k) => [k, after[k]])),
    any: keys.length > 0,
  };
};

// ------------------------------------------------------------------ read ---

export async function menuAdmin(staff: StaffCtx) {
  requireLead(staff);
  const branch = await branchById(staff.branchId);
  const categories = await query<{
    id: number;
    slug: string;
    name_ar: string;
    name_en: string;
    is_visible: boolean;
    version: number;
    products: number;
  }>(
    `select c.id, c.slug, c.name_ar, c.name_en, c.is_visible, c.version,
            (select count(*) from products p where p.category_id = c.id and p.archived_at is null)::int as products
       from categories c where c.shop_id = $1 order by c.sort, c.id`,
    [branch.shop_id],
  );
  const products = await query<ProductRow>(
    `select ${PRODUCT_COLUMNS}
       from products p join categories c on c.id = p.category_id
      where p.shop_id = $1
      order by c.sort, p.sort, p.id`,
    [branch.shop_id],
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
      version: number;
    }[];
  }>(
    `select g.id, g.code, g.name_ar, g.name_en, g.min_select, g.max_select,
            coalesce((select json_agg(json_build_object(
                        'id', o.id, 'nameAr', o.name_ar, 'nameEn', o.name_en,
                        'priceDeltaMinor', o.price_delta_minor, 'isAvailable', o.is_available,
                        'isDefault', o.is_default, 'version', o.version) order by o.sort, o.id)
                        from options o where o.group_id = g.id), '[]') as options
       from option_groups g where g.shop_id = $1 order by g.id`,
    [branch.shop_id],
  );
  const stations = await query<{ code: string; name_ar: string; name_en: string }>(
    'select code, name_ar, name_en from stations where branch_id = $1 order by id',
    [staff.branchId],
  );
  return {
    categories: categories.map((c) => ({
      id: c.id,
      slug: c.slug,
      nameAr: c.name_ar,
      nameEn: c.name_en,
      isVisible: c.is_visible,
      version: c.version,
      products: c.products,
    })),
    products: products.map(productView),
    groups: groups.map((g) => ({
      id: g.id,
      code: g.code,
      nameAr: g.name_ar,
      nameEn: g.name_en,
      minSelect: g.min_select,
      maxSelect: g.max_select,
      options: g.options,
    })),
    stations: stations.map((s) => ({ code: s.code, nameAr: s.name_ar, nameEn: s.name_en })),
    images: await bundledImages(),
  };
}
export type MenuAdmin = Awaited<ReturnType<typeof menuAdmin>>;

// -------------------------------------------------------------- products ---

async function checkProductInput(db: pg.PoolClient, staff: StaffCtx, shopId: number, input: ProductInput) {
  const category = await one(
    'select id from categories where id = $1 and shop_id = $2',
    [input.categoryId, shopId],
    db,
  );
  if (!category) throw badRequest('invalid_category', 'Choose one of this shop’s categories.');
  const station = await one(
    'select id from stations where branch_id = $1 and code = $2',
    [staff.branchId, input.stationCode],
    db,
  );
  if (!station) throw badRequest('invalid_station', 'Choose one of this branch’s preparation stations.');
  if (input.image !== null && !(await bundledImages()).includes(input.image))
    throw badRequest('invalid_image', 'Choose one of the pictures offered.');
  const groupIds = [...new Set(input.groupIds)];
  if (groupIds.length > 0) {
    const found = await query(
      'select id from option_groups where shop_id = $1 and id = any ($2::bigint[])',
      [shopId, groupIds],
      db,
    );
    if (found.length !== groupIds.length)
      throw badRequest('invalid_group', 'One of the option groups does not belong to this shop.');
  }
  if (input.priceMinor + (await lowestDelta(db, groupIds)) < 0)
    throw badRequest(
      'price_below_zero',
      'With the cheapest options this price would fall below zero. Raise the price or change the options.',
    );
  return groupIds;
}

async function setGroups(db: pg.PoolClient, productId: number, groupIds: number[]) {
  await db.query('delete from product_option_groups where product_id = $1', [productId]);
  for (const [sort, groupId] of groupIds.entries())
    await db.query('insert into product_option_groups (product_id, group_id, sort) values ($1, $2, $3)', [
      productId,
      groupId,
      sort,
    ]);
}

/** Create a product, or save changes to one. Returns its id. */
export async function saveProduct(staff: StaffCtx, input: ProductInput): Promise<{ id: number }> {
  requireLead(staff);
  return tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const shopId = branch.shop_id;
    const groupIds = await checkProductInput(db, staff, shopId, input);
    const values = [
      input.categoryId,
      input.stationCode,
      input.nameAr,
      input.nameEn,
      input.descAr,
      input.descEn,
      input.priceMinor,
      input.image,
      input.isAvailable,
      input.isFeatured,
      input.prepMinutes,
      input.stockQty,
      input.maxPerOrder,
    ];

    if (input.id === undefined) {
      const slug = await freeSlug(db, 'products', shopId, input.nameEn);
      const created = await one<{ id: number }>(
        `insert into products (category_id, station_code, name_ar, name_en, desc_ar, desc_en, price_minor, image,
                               is_available, is_featured, prep_minutes, stock_qty, max_per_order, shop_id, slug, sort)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
                 (select coalesce(max(sort), -1) + 1 from products where category_id = $1))
         returning id`,
        [...values, shopId, slug],
        db,
      );
      const id = created!.id;
      await setGroups(db, id, groupIds);
      await audit(db, staff, 'product.create', 'product', id, null, null, {
        nameEn: input.nameEn,
        priceMinor: input.priceMinor,
        categoryId: input.categoryId,
      });
      await notifyMenu(db, staff.branchId);
      return { id };
    }

    const before = await one<ProductRow>(
      `select ${PRODUCT_COLUMNS} from products p where p.id = $1 and p.shop_id = $2 for update of p`,
      [input.id, shopId],
      db,
    );
    if (!before) throw notFound('Product');
    if (input.version !== before.version) throw stale(before.version);

    await db.query(
      `update products
          set category_id = $1, station_code = $2, name_ar = $3, name_en = $4, desc_ar = $5, desc_en = $6,
              price_minor = $7, image = $8, is_available = $9, is_featured = $10, prep_minutes = $11,
              stock_qty = $12, max_per_order = $13, version = version + 1, updated_at = now()
        where id = $14`,
      [...values, input.id],
    );
    await setGroups(db, input.id, groupIds);
    const diff = changed(editable(productView(before)), editable({ ...input, groupIds }));
    if (diff.any)
      await audit(db, staff, 'product.update', 'product', input.id, null, diff.before, diff.after);
    await notifyMenu(db, staff.branchId);
    return { id: input.id };
  });
}

/** Take a product off the menu for good (or bring it back). Its past orders are untouched. */
export async function archiveProduct(staff: StaffCtx, productId: number, version: number, archived: boolean) {
  requireLead(staff);
  await tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const before = await one<{ version: number; archived_at: Date | null }>(
      'select version, archived_at from products where id = $1 and shop_id = $2 for update',
      [productId, branch.shop_id],
      db,
    );
    if (!before) throw notFound('Product');
    if (version !== before.version) throw stale(before.version);
    if ((before.archived_at !== null) === archived) return;
    await db.query(
      `update products set archived_at = case when $2 then now() else null end,
                           version = version + 1, updated_at = now()
        where id = $1`,
      [productId, archived],
    );
    await audit(
      db,
      staff,
      archived ? 'product.archive' : 'product.restore',
      'product',
      productId,
      null,
      null,
      null,
    );
    await notifyMenu(db, staff.branchId);
  });
}

// --------------------------------------------------------------- options ---

interface GroupInput {
  nameAr: string;
  nameEn: string;
  minSelect: number;
  maxSelect: number;
  options: { nameAr: string; nameEn: string; priceDeltaMinor: number }[];
}

export async function createGroup(staff: StaffCtx, input: GroupInput) {
  requireLead(staff);
  if (input.minSelect > input.maxSelect || input.maxSelect > input.options.length)
    throw badRequest('invalid_group', 'Invalid selection limits.');
  for (const key of ['nameAr', 'nameEn'] as const) {
    if (new Set(input.options.map((o) => o[key].toLowerCase())).size !== input.options.length)
      throw badRequest('invalid_group', 'Choices must have distinct names.');
  }
  // A stable letters-only code fits the existing constraint and prevents duplicate submissions.
  const code =
    'custom_' +
    createHash('sha256')
      .update(JSON.stringify([input.nameAr, input.nameEn.toLowerCase()]))
      .digest('hex')
      .slice(0, 22)
      .replace(/[0-9]/g, (n) => String.fromCharCode(103 + Number(n)));
  return tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const group = await one<{ id: number }>(
      'insert into option_groups(shop_id,code,name_ar,name_en,min_select,max_select) values($1,$2,$3,$4,$5,$6) on conflict(shop_id,code) do nothing returning id',
      [branch.shop_id, code, input.nameAr, input.nameEn, input.minSelect, input.maxSelect],
      db,
    );
    if (!group) throw conflict('duplicate_group', 'That group already exists.');
    for (const [sort, o] of input.options.entries())
      await db.query(
        'insert into options(group_id,name_ar,name_en,price_delta_minor,sort) values($1,$2,$3,$4,$5)',
        [group.id, o.nameAr, o.nameEn, o.priceDeltaMinor, sort],
      );
    await audit(db, staff, 'group.create', 'option_group', group.id, null, null, input);
    await notifyMenu(db, staff.branchId);
    return group;
  });
}

export async function moveCategory(staff: StaffCtx, ids: number[], index: number) {
  requireLead(staff);
  return tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const rows = await query<{ id: number }>(
      'select id from categories where shop_id=$1 order by sort,id for update',
      [branch.shop_id],
      db,
    );
    if (
      index < 1 ||
      index >= ids.length ||
      rows.length !== ids.length ||
      rows.some((r, i) => r.id !== ids[i])
    )
      throw stale(0);
    const after = ids.slice();
    after.splice(index - 1, 2, ids[index]!, ids[index - 1]!);
    await db.query(
      'update categories set sort=array_position($1::bigint[],id),version=version+1 where shop_id=$2',
      [after, branch.shop_id],
    );
    await audit(db, staff, 'category.move', 'category', ids[index]!, null, ids, after);
    await notifyMenu(db, staff.branchId);
  });
}

/** Rename an option, change what it adds to the price, or mark it unavailable. */
export async function saveOption(staff: StaffCtx, input: OptionInput) {
  requireLead(staff);
  await tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const before = await one<{
      group_id: number;
      name_ar: string;
      name_en: string;
      price_delta_minor: number;
      is_available: boolean;
      version: number;
    }>(
      `select o.group_id, o.name_ar, o.name_en, o.price_delta_minor, o.is_available, o.version
         from options o join option_groups g on g.id = o.group_id
        where o.id = $1 and g.shop_id = $2 for update of o`,
      [input.id, branch.shop_id],
      db,
    );
    if (!before) throw notFound('Option');
    if (input.version !== before.version) throw stale(before.version);
    await db.query(
      `update options set name_ar = $2, name_en = $3, price_delta_minor = $4, is_available = $5,
                          version = version + 1
        where id = $1`,
      [input.id, input.nameAr, input.nameEn, input.priceDeltaMinor, input.isAvailable],
    );
    // A discount on an option must not be able to push any product that uses it below zero.
    const broken = await query<{ id: number; price_minor: number; group_ids: number[] }>(
      `select p.id, p.price_minor,
              (select array_agg(pg2.group_id) from product_option_groups pg2 where pg2.product_id = p.id) as group_ids
         from products p join product_option_groups pg on pg.product_id = p.id
        where pg.group_id = $1 and p.archived_at is null`,
      [before.group_id],
      db,
    );
    for (const p of broken)
      if (p.price_minor + (await lowestDelta(db, p.group_ids)) < 0)
        throw badRequest(
          'price_below_zero',
          'This discount would take a product’s price below zero. Use a smaller amount.',
        );
    const diff = changed(
      {
        nameAr: before.name_ar,
        nameEn: before.name_en,
        priceDeltaMinor: before.price_delta_minor,
        isAvailable: before.is_available,
      },
      {
        nameAr: input.nameAr,
        nameEn: input.nameEn,
        priceDeltaMinor: input.priceDeltaMinor,
        isAvailable: input.isAvailable,
      },
    );
    if (diff.any) await audit(db, staff, 'option.update', 'option', input.id, null, diff.before, diff.after);
    await notifyMenu(db, staff.branchId);
  });
}

// ------------------------------------------------------------ categories ---

/** Create a category, rename one, or hide it (which hides its products from customers). */
export async function saveCategory(staff: StaffCtx, input: CategoryInput): Promise<{ id: number }> {
  requireLead(staff);
  return tx(async (db) => {
    const branch = await branchById(staff.branchId, db);
    const shopId = branch.shop_id;
    if (input.id === undefined) {
      const slug = await freeSlug(db, 'categories', shopId, input.nameEn);
      const created = await one<{ id: number }>(
        `insert into categories (shop_id, slug, name_ar, name_en, is_visible, sort)
         values ($1, $2, $3, $4, $5, (select coalesce(max(sort), -1) + 1 from categories where shop_id = $1))
         returning id`,
        [shopId, slug, input.nameAr, input.nameEn, input.isVisible],
        db,
      );
      await audit(db, staff, 'category.create', 'category', created!.id, null, null, {
        nameEn: input.nameEn,
      });
      await notifyMenu(db, staff.branchId);
      return { id: created!.id };
    }
    const before = await one<{ name_ar: string; name_en: string; is_visible: boolean; version: number }>(
      'select name_ar, name_en, is_visible, version from categories where id = $1 and shop_id = $2 for update',
      [input.id, shopId],
      db,
    );
    if (!before) throw notFound('Category');
    if (input.version !== before.version) throw stale(before.version);
    await db.query(
      'update categories set name_ar = $2, name_en = $3, is_visible = $4, version = version + 1 where id = $1',
      [input.id, input.nameAr, input.nameEn, input.isVisible],
    );
    const diff = changed(
      { nameAr: before.name_ar, nameEn: before.name_en, isVisible: before.is_visible },
      { nameAr: input.nameAr, nameEn: input.nameEn, isVisible: input.isVisible },
    );
    if (diff.any)
      await audit(db, staff, 'category.update', 'category', input.id, null, diff.before, diff.after);
    await notifyMenu(db, staff.branchId);
    return { id: input.id };
  });
}
